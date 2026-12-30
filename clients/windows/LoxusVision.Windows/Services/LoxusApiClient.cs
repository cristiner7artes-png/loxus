using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using LoxusVision.Windows.Models;

namespace LoxusVision.Windows.Services;

public sealed class LoxusApiClient : IDisposable
{
    private readonly HttpClient _http = new();
    private ClientWebSocket? _ws;
    private string _baseUrl = "http://localhost:3000";
    private string _firebaseIdToken = string.Empty;

    public event Action<VisionSignalSnapshotDto>? OnSignalReceived;

    public void Configure(string baseUrl, string firebaseIdToken)
    {
        _baseUrl = baseUrl.TrimEnd('/');
        _firebaseIdToken = firebaseIdToken.Trim();
        _http.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", _firebaseIdToken);
    }

    public async Task ConnectWebSocketAsync(CancellationToken ct)
    {
        _ws?.Dispose();
        _ws = new ClientWebSocket();
        var wsUri = _baseUrl.Replace("https://", "wss://").Replace("http://", "ws://") + "/ws";
        await _ws.ConnectAsync(new Uri(wsUri), ct);

        var authPayload = JsonSerializer.Serialize(new { type = "auth", token = _firebaseIdToken });
        await _ws.SendAsync(Encoding.UTF8.GetBytes(authPayload), WebSocketMessageType.Text, true, ct);

        _ = Task.Run(async () =>
        {
            var buf = new byte[16384];
            while (_ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var res = await _ws.ReceiveAsync(buf, ct);
                if (res.MessageType == WebSocketMessageType.Close) break;
                var json = Encoding.UTF8.GetString(buf, 0, res.Count);
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.TryGetProperty("event", out var ev) &&
                    ev.GetString() == "vision:update" &&
                    doc.RootElement.TryGetProperty("payload", out var payload) &&
                    payload.TryGetProperty("signalSnapshot", out var snapEl))
                {
                    var snap = JsonSerializer.Deserialize<VisionSignalSnapshotDto>(snapEl.GetRawText());
                    if (snap != null) OnSignalReceived?.Invoke(snap);
                }
            }
        }, ct);
    }

    public async Task SendControlActionAsync(string action, VisionCalibrationDto calibration)
    {
        var body = JsonSerializer.Serialize(new
        {
            action,
            clientDevice = "windows",
            calibration
        });
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        var resp = await _http.PostAsync($"{_baseUrl}/api/vision/session", content);
        resp.EnsureSuccessStatusCode();
    }

    public async Task<VisionSignalSnapshotDto?> AnalyzeFrameAsync(byte[] pngBytes, VisionCalibrationDto calibration)
    {
        var base64 = Convert.ToBase64String(pngBytes);
        var body = JsonSerializer.Serialize(new
        {
            mode = "screen_png",
            imageBase64 = base64,
            clientDevice = "windows",
            calibration
        });
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        var resp = await _http.PostAsync($"{_baseUrl}/api/vision/analyze-frame", content);
        resp.EnsureSuccessStatusCode();
        var raw = await resp.Content.ReadAsStringAsync();
        var parsed = JsonSerializer.Deserialize<VisionAnalyzeResponse>(raw);
        return parsed?.SignalSnapshot;
    }

    public void Dispose()
    {
        _ws?.Dispose();
        _http.Dispose();
    }
}
