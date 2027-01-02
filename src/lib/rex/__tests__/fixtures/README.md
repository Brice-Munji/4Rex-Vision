# Test fixtures — provenance

`mt5-eurusd-daily-real.png` — a genuine MetaTrader 5 EUR/USD Daily chart
screenshot (black/white candlesticks, standard MT5 default theme), used by
`classify-chart.test.ts` to verify the local, model-free chart classifier
correctly recognizes monochrome (non-red/green) candlestick charts.

Source: https://commons.wikimedia.org/wiki/File:Candlestick_Chart_in_MetaTrader_5.png
Author: Enivid
License: Creative Commons Attribution-Share Alike 4.0 International (CC BY-SA 4.0)
Retrieved: via direct download from upload.wikimedia.org, unmodified.

`eurusd-ohlc-bar-chart-real.png` — a genuine OHLC bar chart (EUR/USD,
October 2009, daily), a different monochrome chart STYLE from candlesticks
(thin vertical bars with left/right tick marks, no filled bodies at all),
used as a second, independent real-world check that the classifier fix
generalizes beyond literal candlestick shapes to monochrome chart structure
in general.

Source: https://commons.wikimedia.org/wiki/File:Bar_chart_EURUSD_October_2009.PNG
Author: Lyakhovskiy Pavel
License: Creative Commons Attribution-Share Alike 3.0 Unported (CC BY-SA 3.0) / GNU FDL 1.2+ (dual-licensed)
Retrieved: via direct download from upload.wikimedia.org, unmodified.
