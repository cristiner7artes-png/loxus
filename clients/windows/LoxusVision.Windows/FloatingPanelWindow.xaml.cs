using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using LoxusVision.Windows.Models;

namespace LoxusVision.Windows;

public partial class FloatingPanelWindow : Window
{
    public event Action? StartRequested;
    public event Action? PauseRequested;
    public event Action? ResumeRequested;
    public event Action? StopRequested;

    public FloatingPanelWindow()
    {
        InitializeComponent();
    }

    public void UpdateSignal(VisionSignalSnapshotDto snap, string statusLabel)
    {
        Dispatcher.Invoke(() =>
        {
            TxtStatus.Text = statusLabel;
            TxtAssetTf.Text = $"{snap.Asset} · {snap.Timeframe}";
            TxtSignal.Text = !snap.ReadingAvailable
                ? "LEITURA INDISPONÍVEL"
                : snap.Signal == "CALL"
                    ? "CALL — COMPRA"
                    : snap.Signal == "PUT"
                        ? "PUT — VENDA"
                        : "SEM ENTRADA";
            TxtSignal.Foreground = snap.Signal switch
            {
                "CALL" when snap.ReadingAvailable => Brushes.MediumSpringGreen,
                "PUT" when snap.ReadingAvailable => Brushes.IndianRed,
                _ => Brushes.CornflowerBlue
            };
            TxtMeta.Text = $"Tendência: {snap.trendNameOrFallback(snap.Trend)} · Exp: {snap.SuggestedExpirationMinutes}m · Conf.: {snap.ConfirmationLevel}";
            TxtReason.Text = snap.Explanation;
        });
    }

    private void Header_MouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.LeftButton == MouseButtonState.Pressed) DragMove();
    }

    private void BtnStart_Click(object sender, RoutedEventArgs e) => StartRequested?.Invoke();
    private void BtnPause_Click(object sender, RoutedEventArgs e) => PauseRequested?.Invoke();
    private void BtnResume_Click(object sender, RoutedEventArgs e) => ResumeRequested?.Invoke();
    private void BtnStop_Click(object sender, RoutedEventArgs e) => StopRequested?.Invoke();
}

internal static class SignalUiExtensions
{
    public static string trendNameOrFallback(this VisionSignalSnapshotDto _, string trend) =>
        string.IsNullOrWhiteSpace(trend) ? "lateral" : trend;
}
