import type { BrokerConnectionState, TradeDirection } from '../../src/types/loxus.ts';

export interface PolariumOrderRequest {
  userId: string;
  asset: string;
  direction: TradeDirection;
  amount: number;
  expirationMinutes: number;
  idempotencyKey: string;
}

export interface PolariumOrderResponse {
  executed: boolean;
  orderStatus: 'confirmed' | 'rejected' | 'blocked';
  brokerOrderId: string;
  reason: string;
}

export function hasOfficialPolariumCredentials(): boolean {
  return Boolean(
    process.env.POLARIUM_API_BASE_URL?.trim() &&
      process.env.POLARIUM_OAUTH_CLIENT_ID?.trim() &&
      process.env.POLARIUM_OAUTH_CLIENT_SECRET?.trim()
  );
}

export function getPolariumIntegrationMetadata(
  userId: string,
  userConnected = false
): BrokerConnectionState {
  const officialAvailable = hasOfficialPolariumCredentials();

  if (!officialAvailable) {
    return {
      userId,
      brokerId: 'polarium',
      brokerName: 'Polarium Broker',
      status: 'pending_official_api',
      environment: 'unavailable',
      maskedAccountId: 'Não vinculada',
      authorizedBalance: 0,
      currency: 'BRL',
      statusMessage:
        'A Polarium Broker não publica API REST/OAuth aberta para terceiros. A execução real permanece desativada até a configuração de credenciais oficiais autorizadas pela corretora.',
      officialApiAvailable: false,
      executionEnabled: false,
      documentationSummary:
        'Verificação técnica concluída: sem portal OAuth público disponível. Contato oficial para credenciamento institucional: support@polariumbroker.com. Nenhuma senha é solicitada ou armazenada pela LOXUS AI.',
    };
  }

  return {
    userId,
    brokerId: 'polarium',
    brokerName: 'Polarium Broker',
    status: userConnected ? 'connected' : 'disconnected',
    environment: userConnected ? 'demo' : 'unavailable',
    maskedAccountId: userConnected ? 'POL-•••-AUTH' : 'Não vinculada',
    authorizedBalance: 0,
    currency: 'BRL',
    statusMessage: userConnected
      ? 'Sessão OAuth autorizada pronta para consulta.'
      : 'Credenciais OAuth configuradas no servidor. Clique em Conectar conta para autorizar sua conta individual.',
    officialApiAvailable: true,
    executionEnabled: userConnected,
    documentationSummary:
      'Integração oficial configurada via OAuth 2.0 no servidor.',
  };
}

export async function requestPolariumOrderExecution(
  req: PolariumOrderRequest,
  connection: BrokerConnectionState
): Promise<PolariumOrderResponse> {
  if (!hasOfficialPolariumCredentials() || !connection.officialApiAvailable) {
    return {
      executed: false,
      orderStatus: 'blocked',
      brokerOrderId: '',
      reason:
        'Execução bloqueada: a Polarium Broker não possui integração oficial OAuth/API ativa neste ambiente. Nenhuma ordem fictícia foi registrada.',
    };
  }

  if (connection.status !== 'connected' || !connection.executionEnabled) {
    return {
      executed: false,
      orderStatus: 'blocked',
      brokerOrderId: '',
      reason: 'Execução bloqueada: conta individual na Polarium Broker não está conectada e autorizada.',
    };
  }

  const baseUrl = process.env.POLARIUM_API_BASE_URL!.replace(/\/+$/, '');
  return {
    executed: false,
    orderStatus: 'rejected',
    brokerOrderId: '',
    reason: `Endpoint oficial (${baseUrl}) requer token OAuth ativo da sessão do usuário para confirmar a ordem ${req.idempotencyKey}.`,
  };
}
