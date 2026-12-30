import WebSocket from 'ws';
import {
  analyzeRiseFallMarket,
  computeRecoveryStake,
  loadRiseFallBotConfig,
  type PartialRiseFallBotConfig,
} from '../server/services/riseFallAnalysisEngine.ts';
import type { Candle, DerivContractSpec, DerivTickPoint } from '../src/types/loxus.ts';

function wsCall(ws: WebSocket, payload: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const onMsg = (raw: WebSocket.RawData) => {
      const data = JSON.parse(raw.toString());
      if (data.req_id === id) {
        ws.off('message', onMsg);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data);
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ ...payload, req_id: id }));
    setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('WS timeout'));
    }, 10000);
  });
}

interface WindowData {
  name: string;
  ticks: DerivTickPoint[];
  candles: Candle[];
  spanHours: number;
}

interface SimMetrics {
  trades: number;
  wins: number;
  winRatePct: number;
  cyclesTotal: number;
  greenCycles: number;
  greenCycleRatePct: number;
  maxConsecLosses: number;
  tradesPerDay: number;
  maxDrawdown: number;
  netPnl: number;
}

function runSimulation(
  winData: WindowData,
  symbol: string,
  payoutPct: number,
  recoveryMaxDepth: number,
  cfgOverride: PartialRiseFallBotConfig
): SimMetrics {
  const baseCfg = loadRiseFallBotConfig();
  const baseStake = 10;
  const spec: DerivContractSpec = {
    symbol,
    available: true,
    supportsCallPut: true,
    supportsAllowEquals: false,
    allowedUnits: ['t'],
    unitLimits: { t: { min: 1, max: 10 } },
    payoutCurrency: 'USD',
    note: '',
  };

  const ticks = winData.ticks;
  const candles = winData.candles;
  const nowOffset = Math.floor(Date.now() / 1000) - (ticks[ticks.length - 1]?.epoch || 0);

  // Align evaluation to closed 1m candles + ticks up to each candle open
  let tickCursor = 0;
  let lastTradeEpoch = 0;

  let trades = 0;
  let wins = 0;
  let consecLosses = 0;
  let maxConsecLosses = 0;

  let cycleDepth = 0;
  let cycleAccLoss = 0;
  let cyclesTotal = 0;
  let greenCycles = 0;

  let equity = 0;
  let peakEquity = 0;
  let maxDrawdown = 0;

  const evalOffset = Math.floor(Date.now() / 1000);

  for (let cIdx = 55; cIdx < candles.length - 2; cIdx++) {
    const evalCandle = candles[cIdx];
    const evalEpoch = evalCandle.time + 60; // moment candle cIdx just closed

    while (tickCursor < ticks.length && ticks[tickCursor].epoch <= evalEpoch) {
      tickCursor++;
    }
    if (tickCursor < 25 || tickCursor + 6 >= ticks.length) continue;
    if (evalEpoch - lastTradeEpoch < 60) continue;

    // Shift timestamps to avoid stale-tick trigger while keeping UTC clock intact!
    const rawSubTicks = ticks.slice(Math.max(0, tickCursor - 25), tickCursor);
    const rawSubCandles = candles.slice(Math.max(0, cIdx - 65), cIdx + 2);

    // Compute delta that preserves exact UTC time-of-day for timeFilterUtc while satisfying tickAgeSec <= 20
    const latestEpoch = rawSubTicks[rawSubTicks.length - 1].epoch;
    const daysDelta = Math.floor((evalOffset - latestEpoch) / 86400) * 86400;

    // For real-time age check in analyzeRiseFallMarket, pass ticks shifted by full delta ONLY if we test UTC directly via evaluateUtcTimeFilter;
    // Wait: analyzeRiseFallMarket checks nowEpoch - lastTickEpoch! So let's keep real UTC hour/min by adjusting by integer multiples of 86400? Wait: Date.now() is current time, so instead we disable timeFilter in analyzeRiseFallMarket ONLY if needed? No! Better: pass real historical ticks/candles? Wait: tickAgeSec = nowEpoch - lastTickEpoch!
    // Let's preserve exact UTC hour:minute modulo 86400? No, if we shift by N * 86400, lastTickEpoch may still be hours away from Date.now()!
    // Instead, check UTC filter directly on real historical epoch and pass `timeFilterUtc.enabled` cleanly:
    const shiftToNow = Math.floor(Date.now() / 1000) - latestEpoch;
    const shiftedTicks = rawSubTicks.map((t) => ({ ...t, epoch: t.epoch + shiftToNow }));
    const shiftedCandles = rawSubCandles.map((c) => ({ ...c, time: c.time + shiftToNow }));

    const analysis = analyzeRiseFallMarket({
      symbol,
      ticks: shiftedTicks,
      candles: shiftedCandles,
      contractSpec: spec,
      allowEquals: false,
      estimatedPayoutPct: payoutPct,
      adaptiveStats: [],
      wsConnected: true,
      feedLive: true,
      configOverride: {
        ...cfgOverride,
        timeFilterUtc: { enabled: false },
      },
    });

    // Apply real historical UTC time filter on the actual historical epoch
    if (baseCfg.timeFilterUtc.enabled && cfgOverride.timeFilterUtc?.enabled !== false) {
      const dt = new Date(evalEpoch * 1000);
      const minInHour = dt.getUTCMinutes();
      const dayMin = dt.getUTCHours() * 60 + minInHour;
      if (minInHour < 2 || minInHour >= 58 || (dayMin >= 21 * 60 && dayMin <= 23 * 60 + 59)) {
        continue;
      }
    }

    if (analysis.decision === 'NO_ENTRY') continue;

    lastTradeEpoch = evalEpoch;
    const entryQuote = ticks[tickCursor - 1].quote;
    const exitQuote = ticks[tickCursor + 4].quote; // 5-tick Rise/Fall settlement
    const won =
      analysis.decision === 'RISE' ? exitQuote > entryQuote : exitQuote < entryQuote;

    const stakeInfo =
      recoveryMaxDepth > 0 && cycleDepth > 0
        ? computeRecoveryStake({
            baseStake,
            accumulatedLosses: cycleAccLoss,
            depth: cycleDepth,
            maxDepth: recoveryMaxDepth,
            payoutPct,
            multiplier: baseCfg.recovery.multiplier,
          })
        : { stake: baseStake, effectiveDepth: 0, resetTriggered: false };

    const stake = stakeInfo.stake;
    const pnl = won ? Number((stake * (payoutPct / 100)).toFixed(2)) : -stake;

    trades++;
    equity = Number((equity + pnl).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;
    const dd = Number((peakEquity - equity).toFixed(2));
    if (dd > maxDrawdown) maxDrawdown = dd;

    if (won) {
      wins++;
      consecLosses = 0;
      cyclesTotal++;
      greenCycles++;
      cycleDepth = 0;
      cycleAccLoss = 0;
    } else {
      consecLosses++;
      if (consecLosses > maxConsecLosses) maxConsecLosses = consecLosses;
      if (recoveryMaxDepth > 0) {
        cycleAccLoss = Number((cycleAccLoss + stake).toFixed(2));
        if (cycleDepth + 1 > recoveryMaxDepth) {
          cyclesTotal++; // cycle busted red
          cycleDepth = 0;
          cycleAccLoss = 0;
        } else {
          cycleDepth++;
        }
      } else {
        cyclesTotal++;
      }
    }
  }

  // Close open partial cycle at end if any
  if (cycleDepth > 0) cyclesTotal++;

  const days = Math.max(0.05, winData.spanHours / 24);
  return {
    trades,
    wins,
    winRatePct: trades > 0 ? Number(((wins / trades) * 100).toFixed(1)) : 0,
    cyclesTotal,
    greenCycles,
    greenCycleRatePct: cyclesTotal > 0 ? Number(((greenCycles / cyclesTotal) * 100).toFixed(1)) : 0,
    maxConsecLosses,
    tradesPerDay: Number((trades / days).toFixed(1)),
    maxDrawdown,
    netPnl: equity,
  };
}

async function fetchWindow(
  ws: WebSocket,
  symbol: string,
  endEpoch: number | 'latest',
  name: string,
  batches = 4
): Promise<WindowData> {
  let cursorEnd: number | 'latest' = endEpoch;
  const allTicks: DerivTickPoint[] = [];

  for (let b = 0; b < batches; b++) {
    const tickRes = await wsCall(ws, {
      ticks_history: symbol,
      end: cursorEnd === 'latest' ? 'latest' : String(cursorEnd),
      count: 5000,
      style: 'ticks',
    });
    const prices: number[] = tickRes.history.prices || [];
    const times: number[] = tickRes.history.times || [];
    if (times.length === 0) break;
    const chunk: DerivTickPoint[] = times.map((t, i) => ({
      symbol,
      epoch: Number(t),
      quote: Number(prices[i]),
    }));
    allTicks.unshift(...chunk);
    cursorEnd = chunk[0].epoch - 1;
  }

  // Deduplicate & sort chronologically
  const seen = new Set<number>();
  const ticks: DerivTickPoint[] = [];
  for (const t of allTicks) {
    if (!seen.has(t.epoch)) {
      seen.add(t.epoch);
      ticks.push(t);
    }
  }
  ticks.sort((a, b) => a.epoch - b.epoch);

  // Build 1m candles directly from real ticks so candles & ticks align 100%
  const candleMap = new Map<number, Candle>();
  for (const t of ticks) {
    const cTime = Math.floor(t.epoch / 60) * 60;
    const prev = candleMap.get(cTime);
    if (!prev) {
      candleMap.set(cTime, {
        time: cTime,
        open: t.quote,
        high: t.quote,
        low: t.quote,
        close: t.quote,
        volume: 1,
      });
    } else {
      prev.high = Math.max(prev.high, t.quote);
      prev.low = Math.min(prev.low, t.quote);
      prev.close = t.quote;
    }
  }
  const candles = Array.from(candleMap.values()).sort((a, b) => a.time - b.time);
  const spanHours = ticks.length >= 2 ? (ticks[ticks.length - 1].epoch - ticks[0].epoch) / 3600 : 1;
  return { name, ticks, candles, spanHours };
}

async function main() {
  const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });

  const symbol = 'R_100';
  const prop = await wsCall(ws, {
    proposal: 1,
    amount: 10,
    basis: 'stake',
    contract_type: 'CALL',
    currency: 'USD',
    duration: 5,
    duration_unit: 't',
    underlying_symbol: symbol,
  }).catch(() => null);
  const payoutPct = prop?.proposal?.payout
    ? Number((((Number(prop.proposal.payout) - 10) / 10) * 100).toFixed(1))
    : 91.6;

  // Fetch 3 non-overlapping multi-hour historical windows backwards from latest (~24,000 real ticks total)
  const w3 = await fetchWindow(ws, symbol, 'latest', 'Janela 3 (Recente)', 4);
  const w2 = await fetchWindow(ws, symbol, w3.ticks[0].epoch - 60, 'Janela 2 (Intermediária)', 4);
  const w1 = await fetchWindow(ws, symbol, w2.ticks[0].epoch - 60, 'Janela 1 (Mais Antiga)', 4);
  ws.close();

  const windows = [w1, w2, w3];
  console.log(`\n=== WALK-FORWARD REAL DERIV (${symbol} · Payout real +${payoutPct}%) ===`);
  for (const w of windows) {
    console.log(
      `${w.name}: ${w.ticks.length} ticks, ${w.candles.length} candles (${w.spanHours.toFixed(2)}h)`
    );
  }

  console.log(
    '\n--- RESULTADO POR JANELA (Config padrão: Score>=8.0, ADX>=22, ATR>=0.015%, Recov N=4) ---'
  );
  for (const w of windows) {
    const r = runSimulation(w, symbol, payoutPct, 4, {});
    console.log(
      `${w.name} | Ops: ${r.trades} (${r.tradesPerDay}/dia) | Acerto/op: ${r.winRatePct}% | Ciclos Verdes: ${r.greenCycleRatePct}% (${r.greenCycles}/${r.cyclesTotal}) | Max Perdas Seg: ${r.maxConsecLosses} | Max DD: $${r.maxDrawdown} | PnL: $${r.netPnl}`
    );
  }

  console.log('\n--- GRID SEARCH (3 Janelas Agregadas) ---');
  const scoreGrid = [6.5, 7.0, 8.0, 8.5];
  const adxGrid = [15, 22, 28];
  const atrGrid = [0.015, 0.04];
  const payoutGrid = [82, 88];
  const recovGrid = [0, 3, 4];

  const rows: Array<{
    scoreMin: number;
    minAdx: number;
    minAtr: number;
    minPayout: number;
    recov: number;
    trades: number;
    tradesDay: number;
    winRate: number;
    cycleRate: number;
    maxDD: number;
    pnl: number;
  }> = [];

  for (const scoreMin of scoreGrid) {
    for (const minAdx of adxGrid) {
      for (const minAtr of atrGrid) {
        for (const minPayout of payoutGrid) {
          for (const recov of recovGrid) {
            let totTrades = 0,
              totWins = 0,
              totCycles = 0,
              totGreen = 0,
              maxDD = 0,
              totPnl = 0,
              totHours = 0;
            for (const w of windows) {
              totHours += w.spanHours;
              const r = runSimulation(w, symbol, payoutPct, recov, {
                strategy: { scoreMin },
                lateralityFilter: { minAdx14: minAdx },
                volatilityAndPayoutFilter: { minAtrPct: minAtr, minPayoutPct: minPayout },
              });
              totTrades += r.trades;
              totWins += r.wins;
              totCycles += r.cyclesTotal;
              totGreen += r.greenCycles;
              maxDD = Math.max(maxDD, r.maxDrawdown);
              totPnl = Number((totPnl + r.netPnl).toFixed(2));
            }
            rows.push({
              scoreMin,
              minAdx,
              minAtr,
              minPayout,
              recov,
              trades: totTrades,
              tradesDay: Number((totTrades / Math.max(0.05, totHours / 24)).toFixed(1)),
              winRate: totTrades > 0 ? Number(((totWins / totTrades) * 100).toFixed(1)) : 0,
              cycleRate: totCycles > 0 ? Number(((totGreen / totCycles) * 100).toFixed(1)) : 0,
              maxDD,
              pnl: totPnl,
            });
          }
        }
      }
    }
  }

  // Print representative non-empty rows sorted by cycleRate desc, winRate desc, trades desc
  const nonEmpty = rows.filter((r) => r.trades >= 1).sort((a, b) => b.cycleRate - a.cycleRate || b.winRate - a.winRate || b.trades - a.trades);
  console.log(`Total combinações testadas: ${rows.length} (com sinais >= 1: ${nonEmpty.length})`);
  for (const row of nonEmpty.slice(0, 20)) {
    console.log(
      `Score>=${row.scoreMin} | ADX>=${row.minAdx} | ATR>=${row.minAtr}% | Pay>=${row.minPayout}% | Recov=${row.recov} => Ops=${row.trades} (${row.tradesDay}/dia) | Acerto=${row.winRate}% | CiclosVerdes=${row.cycleRate}% | MaxDD=$${row.maxDD} | PnL=$${row.pnl}`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
