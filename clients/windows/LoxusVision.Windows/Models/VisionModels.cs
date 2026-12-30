using System.Text.Json.Serialization;

namespace LoxusVision.Windows.Models;

public sealed class VisionCalibrationDto
{
    [JsonPropertyName("asset")] public string Asset { get; set; } = "EUR/USD";
    [JsonPropertyName("timeframe")] public string Timeframe { get; set; } = "1m";
    [JsonPropertyName("platformSource")] public string PlatformSource { get; set; } = "stockity_screen";
    [JsonPropertyName("roiX")] public double RoiX { get; set; } = 0.06;
    [JsonPropertyName("roiY")] public double RoiY { get; set; } = 0.12;
    [JsonPropertyName("roiW")] public double RoiW { get; set; } = 0.78;
    [JsonPropertyName("roiH")] public double RoiH { get; set; } = 0.72;
    [JsonPropertyName("bullishHex")] public string BullishHex { get; set; } = "#0FAF59";
    [JsonPropertyName("bearishHex")] public string BearishHex { get; set; } = "#F6465D";
    [JsonPropertyName("colorTolerance")] public int ColorTolerance { get; set; } = 58;
    [JsonPropertyName("captureIntervalMs")] public int CaptureIntervalMs { get; set; } = 2500;
    [JsonPropertyName("strictMode")] public bool StrictMode { get; set; } = true;
}

public sealed class VisionSignalSnapshotDto
{
    [JsonPropertyName("asset")] public string Asset { get; set; } = "EUR/USD";
    [JsonPropertyName("timeframe")] public string Timeframe { get; set; } = "1m";
    [JsonPropertyName("readingAvailable")] public bool ReadingAvailable { get; set; }
    [JsonPropertyName("signal")] public string Signal { get; set; } = "NO_ENTRY";
    [JsonPropertyName("confirmationLevel")] public string ConfirmationLevel { get; set; } = "fraca";
    [JsonPropertyName("entryTimingMessage")] public string EntryTimingMessage { get; set; } = string.Empty;
    [JsonPropertyName("suggestedExpirationMinutes")] public int SuggestedExpirationMinutes { get; set; } = 1;
    [JsonPropertyName("trend")] public string Trend { get; set; } = "lateral";
    [JsonPropertyName("confidenceScore")] public int ConfidenceScore { get; set; }
    [JsonPropertyName("explanation")] public string Explanation { get; set; } = string.Empty;
}

public sealed class VisionAnalyzeResponse
{
    [JsonPropertyName("signalSnapshot")] public VisionSignalSnapshotDto? SignalSnapshot { get; set; }
}
