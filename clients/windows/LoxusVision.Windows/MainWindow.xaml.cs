using System.Windows;
using LoxusVision.Windows.Models;
using LoxusVision.Windows.Services;

namespace LoxusVision.Windows;

public partial class MainWindow : Window
{
    private readonly LoxusApiClient _api = new();
    private readonly WindowsGraphicsCaptureService _capture = new();
    private readonly VisionCalibrationDto _calibration = new();
    private readonly CancellationTokenSource _cts = new();
    private FloatingPanelWindow? _floating;

    public MainWindow()
    {
        InitializeComponent();
        _api.OnSignalReceived += snap => _floating?.UpdateSignal(snap, "Lendo em tempo real");
    }

    private async void BtnPickWindow_Click(object sender, RoutedEventArgs e)
    {
        var ok = await _capture.PickCaptureTargetAsync(this);
        TxtTarget.Text = ok
            ? $"Janela selecionada: {_capture.SelectedTargetName}"
            : "Seleção cancelada ou Windows Graphics Capture indisponível.";
    }

    private void BtnOpenFloating_Click(object sender, RoutedEventArgs e)
    {
        if (_floating == null)
        {
            _floating = new FloatingPanelWindow();
            _floating.StartRequested += () => BtnStart_Click(this, new RoutedEventArgs());
            _floating.PauseRequested += async () =>
            {
                _capture.Pause();
                await _api.SendControlActionAsync("pause", _calibration);
            };
            _floating.ResumeRequested += async () =>
            {
                _capture.Resume();
                await _api.SendControlActionAsync("resume", _calibration);
            };
            _floating.StopRequested += () => BtnStop_Click(this, new RoutedEventArgs());
        }
        _floating.Show();
    }

    private async void BtnStart_Click(object sender, RoutedEventArgs e)
    {
        _api.Configure(TxtServerUrl.Text, TxtToken.Password);
        await _api.ConnectWebSocketAsync(_cts.Token);
        await _api.SendControlActionAsync("start", _calibration);
        _capture.StartLoop(_calibration.CaptureIntervalMs, async png =>
        {
            var snap = await _api.AnalyzeFrameAsync(png, _calibration);
            if (snap != null) _floating?.UpdateSignal(snap, "Lendo em tempo real");
        });
    }

    private async void BtnStop_Click(object sender, RoutedEventArgs e)
    {
        _capture.Stop();
        await _api.SendControlActionAsync("stop", _calibration);
    }

    protected override void OnClosed(EventArgs e)
    {
        _cts.Cancel();
        _capture.Dispose();
        _api.Dispose();
        base.OnClosed(e);
    }
}
