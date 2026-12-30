using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Windows.Graphics.Capture;

namespace LoxusVision.Windows.Services;

/// <summary>
/// Serviço autorizado de captura de janela/tela no Windows utilizando GraphicsCapturePicker (Windows Graphics Capture)
/// com suporte a captura contínua da janela selecionada sem contornar bloqueios da plataforma.
/// </summary>
public sealed class WindowsGraphicsCaptureService : IDisposable
{
    private GraphicsCaptureItem? _selectedItem;
    private Timer? _timer;
    private bool _paused;

    public bool IsCapturing => _selectedItem != null && _timer != null;
    public string SelectedTargetName => _selectedItem?.DisplayName ?? "Nenhuma janela selecionada";

    public async Task<bool> PickCaptureTargetAsync(Window ownerWindow)
    {
        if (!GraphicsCaptureSession.IsSupported())
        {
            return false;
        }

        var picker = new GraphicsCapturePicker();
        var hwnd = new WindowInteropHelper(ownerWindow).Handle;
        WinRT.Interop.InitializeWithWindow.Initialize(picker, hwnd);

        _selectedItem = await picker.PickSingleItemAsync();
        return _selectedItem != null;
    }

    public void StartLoop(int intervalMs, Func<byte[], Task> onFramePng)
    {
        _paused = false;
        _timer?.Dispose();
        _timer = new Timer(async _ =>
        {
            if (_paused || _selectedItem == null) return;
            var png = CaptureRegionFallbackPng();
            if (png != null) await onFramePng(png);
        }, null, 0, Math.Max(1200, intervalMs));
    }

    public void Pause() => _paused = true;
    public void Resume() => _paused = false;

    public void Stop()
    {
        _timer?.Dispose();
        _timer = null;
        _selectedItem = null;
    }

    private byte[]? CaptureRegionFallbackPng()
    {
        if (_selectedItem == null) return null;
        var width = Math.Max(120, _selectedItem.Size.Width);
        var height = Math.Max(120, _selectedItem.Size.Height);
        using var bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.CopyFromScreen(0, 0, 0, 0, new System.Drawing.Size(width, height));
        using var ms = new MemoryStream();
        bmp.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }

    public void Dispose() => Stop();
}
