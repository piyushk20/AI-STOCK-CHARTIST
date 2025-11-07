import { GoogleGenAI, Type } from "@google/genai";
import type { AnalysisReport } from '../types';

const API_KEY = process.env.API_KEY;

if (!API_KEY) {
  throw new Error("API_KEY environment variable not set.");
}

const ai = new GoogleGenAI({ apiKey: API_KEY });

/**
 * A centralized fetch utility that tries multiple CORS proxies for robustness.
 * @param baseUrl The URL to fetch.
 * @returns The JSON response from the first successful proxy.
 * @throws An error if all proxies fail.
 */
const fetchWithFallbacks = async (baseUrl: string): Promise<any> => {
    // A list of proxy wrappers. They help bypass CORS restrictions from the client-side.
    // This list is periodically updated to ensure reliability.
    const proxies = [
        (url: string) => `https://cors.bridged.cc/${url}`, // A more robust proxy
        (url: string) => `https://corsproxy.io/?${encodeURIComponent(url)}`, // Alternative
        (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, // Fallback
    ];

    let lastError: Error | null = null;

    for (const proxy of proxies) {
        const proxyUrl = proxy(baseUrl);
        try {
            // Increased timeout to give proxies a better chance to respond.
            const response = await fetch(proxyUrl, { signal: AbortSignal.timeout(15000) });
            if (response.ok) {
                return await response.json();
            }
            lastError = new Error(`Proxy fetch failed with status ${response.status}`);
        } catch (error) {
             if (error instanceof DOMException && error.name === 'TimeoutError') {
                lastError = new Error(`Request via proxy timed out.`);
             } else {
                lastError = error instanceof Error ? error : new Error(String(error));
             }
             console.warn(`Fetch attempt failed:`, lastError.message);
        }
    }

    throw lastError ?? new Error("All data fetching attempts via available proxies failed.");
};


/**
 * A helper function to safely format numbers as strings with 2 decimal places.
 * @param value The number to format.
 * @returns A formatted string or 'N/A' if the value is invalid.
 */
const formatPrice = (value: number | null | undefined): string => {
    if (typeof value === 'number' && isFinite(value)) {
        return value.toFixed(2);
    }
    return 'N/A';
};

/**
 * A helper function to format large numbers (volume, market cap) into a human-readable string.
 * @param value The number to format.
 * @returns A formatted string (e.g., 1.23M, 45.6B) or 'N/A' if the value is invalid.
 */
const formatLargeNumber = (value: number | null | undefined): string => {
    if (typeof value !== 'number' || !isFinite(value)) {
        return 'N/A';
    }
    if (value >= 1e12) {
        return `${(value / 1e12).toFixed(2)}T`;
    }
    if (value >= 1e9) {
        return `${(value / 1e9).toFixed(2)}B`;
    }
    if (value >= 1e6) {
        return `${(value / 1e6).toFixed(2)}M`;
    }
    if (value >= 1e3) {
        return `${(value / 1e3).toFixed(1)}K`;
    }
    return value.toLocaleString();
};

/**
 * Searches for a ticker symbol based on a company name or partial ticker.
 * @param query The search query (e.g., "Reliance Industries").
 * @returns The best matching ticker symbol (e.g., "RELIANCE.NS").
 * @throws An error if a symbol cannot be found.
 */
const findTickerSymbol = async (query: string): Promise<string> => {
    const trimmedQuery = query.trim();
    // If the query looks like a specific ticker, sanitize it by removing all spaces and use it directly.
    if (trimmedQuery.includes('.') || trimmedQuery.includes('^') || trimmedQuery.includes('=')) {
        return trimmedQuery.replace(/\s/g, '').toUpperCase();
    }

    const searchUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(trimmedQuery)}`;
    
    try {
        const data = await fetchWithFallbacks(searchUrl);
        const firstResult = data?.quotes?.[0];
        if (firstResult?.symbol) {
            console.log(`Found symbol ${firstResult.symbol} for query "${trimmedQuery}"`);
            return firstResult.symbol; // Return the best match
        }
    } catch (error) {
        console.warn(`Ticker search for "${trimmedQuery}" failed across all proxies:`, error);
        // Fall through to throw the final error
    }

    // If search fails or returns no results, throw an error.
    throw new Error(`Could not find a valid ticker for '${trimmedQuery}'. Please try a more specific name or a known ticker symbol.`);
};


/**
 * Fetches the latest market price for a given symbol.
 * Designed for polling, so it fails silently to avoid interrupting the UI.
 * @param symbol The asset ticker symbol.
 * @returns The formatted price string or null on failure.
 */
export const fetchLivePrice = async (symbol: string): Promise<string | null> => {
    if (!symbol) return null;
    
    const yahooUrl = `https://query1.finance.yahoo.com/v6/finance/quote?symbols=${symbol}`;
   
    try {
        const data = await fetchWithFallbacks(yahooUrl);
        const price = data?.quoteResponse?.result?.[0]?.regularMarketPrice;

        if (typeof price === 'number') {
            return formatPrice(price);
        }
    } catch (error) {
        // Silently fail for the polling function to avoid spamming console on temp network issues
        if (!(error instanceof DOMException && error.name === 'TimeoutError')) {
             console.warn(`Live price poll failed for ${symbol}:`, error instanceof Error ? error.message : String(error));
        }
    }
    
    return null;
};


/**
 * Fetches near real-time quote and historical price data for a given stock symbol.
 * @param symbol The stock ticker symbol (e.g., 'AAPL', 'RELIANCE.NS').
 * @param timeframe The user-selected timeframe ('Intraday', 'Daily', 'Weekly', 'Monthly').
 * @returns A formatted string with key market data and historical prices.
 * @throws {Error} Throws a user-friendly error if data fetching fails.
 */
const fetchMarketData = async (symbol: string, timeframe: string): Promise<string | null> => {
    if (!symbol) return null;

    let range = '1y', interval = '1d';
    switch (timeframe) {
        case 'Intraday': range = '5d'; interval = '15m'; break;
        case 'Daily': range = '1y'; interval = '1d'; break;
        case 'Weekly': range = '5y'; interval = '1wk'; break;
        case 'Monthly': range = '10y'; interval = '1mo'; break;
    }

    const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=${range}&interval=${interval}`;
   
    try {
        const data = await fetchWithFallbacks(yahooUrl);
        if (data?.chart?.error) {
            throw new Error(`Symbol '${symbol}' not found or has no data. Please check the ticker symbol.`);
        }

        const result = data.chart.result[0];
        if (!result || !result.indicators?.quote?.[0]) {
            throw new Error(`Incomplete data returned for symbol '${symbol}'.`);
        }

        const quote = result.indicators.quote[0];
        const meta = result.meta;

        if (!quote.close || quote.close.every(p => p === null)) {
            throw new Error(`No price data available for symbol '${symbol}'. It may be delisted or invalid.`);
        }

        const latestPrice = meta.regularMarketPrice;
        const previousClose = meta.chartPreviousClose;
        const marketCap = meta.marketCap;
        const volume = [...(result.indicators.quote[0].volume || [])].reverse().find(v => v !== null) ?? undefined;

        const timestamps = result.timestamp || [];
        const ohlcv = {
            open: quote.open || [],
            high: quote.high || [],
            low: quote.low || [],
            close: quote.close || [],
            volume: quote.volume || []
        };

        let historicalDataString = `Historical Data (${interval} interval):\nDate, Open, High, Low, Close, Volume\n`;
        const dataPoints = Math.min(timestamps.length, 50);
        const startIndex = Math.max(0, timestamps.length - dataPoints);

        for(let i = startIndex; i < timestamps.length; i++) {
            if (timestamps[i] === null || ohlcv.close[i] === null) continue;
            const date = new Date(timestamps[i] * 1000).toISOString().split('T')[0];
            historicalDataString += `${date}, ${formatPrice(ohlcv.open[i])}, ${formatPrice(ohlcv.high[i])}, ${formatPrice(ohlcv.low[i])}, ${formatPrice(ohlcv.close[i])}, ${formatLargeNumber(ohlcv.volume[i])}\n`;
        }

        return `
Current Market Data for ${symbol} (${meta.exchangeName}):
- Symbol: ${meta.symbol}
- Current Price: ${formatPrice(latestPrice)}
- Previous Close: ${formatPrice(previousClose)}
- Trading Volume: ${formatLargeNumber(volume)}
- Market Cap: ${formatLargeNumber(marketCap)}

${historicalDataString}
`.trim();

    } catch (error) {
        console.error(`Failed to fetch market data for ${symbol} after all fallbacks:`, error);
        if (error instanceof Error) {
             if (error.message.includes('not found')) throw error;
             if (error.message.includes('timed out')) throw new Error(`Data request for '${symbol}' timed out. The service may be slow.`);
        }
        // Throw a generic but informative error for the user
        throw new Error(`Failed to fetch market data for '${symbol}'. The financial data service may be temporarily unavailable.`);
    }
};

const responseSchema = {
    type: Type.OBJECT,
    properties: {
        summaryTable: {
            type: Type.OBJECT,
            properties: {
                analysisDate: { type: Type.STRING },
                asset: { type: Type.STRING },
                symbol: { type: Type.STRING },
                currentPrice: { type: Type.STRING },
                trend: { type: Type.STRING },
                keySupport: { type: Type.STRING },
                keyResistance: { type: Type.STRING },
                primaryPattern: { type: Type.STRING },
                rsi14: { type: Type.STRING },
                macdSignal: { type: Type.STRING },
                overallSignal: { type: Type.STRING, enum: ['BUY', 'SELL', 'HOLD'] },
                convictionLevel: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
                suggestedAction: { type: Type.STRING }
            },
            required: ['asset', 'symbol', 'currentPrice', 'trend', 'overallSignal', 'convictionLevel']
        },
        marketStructure: {
            type: Type.OBJECT,
            properties: {
                trendIdentification: { type: Type.STRING },
                priceActionAnalysis: { type: Type.STRING },
                momentumEvaluation: { type: Type.STRING },
                swingStructure: { type: Type.STRING }
            },
            required: ['trendIdentification', 'priceActionAnalysis']
        },
        criticalLevels: {
            type: Type.OBJECT,
            properties: {
                r2: { type: Type.STRING },
                r1: { type: Type.STRING },
                currentPrice: { type: Type.STRING },
                s1: { type: Type.STRING },
                s2: { type: Type.STRING }
            },
            required: ['r1', 's1', 'currentPrice']
        },
        indicatorMatrix: {
            type: Type.ARRAY,
            items: {
                type: Type.OBJECT,
                properties: {
                    name: { type: Type.STRING },
                    value: { type: Type.STRING },
                    signal: { type: Type.STRING, enum: ['🟢', '🔴', '⚪'] },
                    interpretation: { type: Type.STRING }
                },
                required: ['name', 'value', 'signal', 'interpretation']
            }
        },
        chartPatterns: {
            type: Type.OBJECT,
            properties: {
                activePattern: {
                    type: Type.OBJECT,
                    properties: {
                        name: { type: Type.STRING },
                        description: { type: Type.STRING }
                    },
                    required: ['name', 'description']
                },
                monitoredPatterns: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ['activePattern', 'monitoredPatterns']
        },
        tradeSetups: {
            type: Type.OBJECT,
            properties: {
                bullish: {
                    type: Type.OBJECT,
                    properties: {
                        entry: { type: Type.STRING },
                        target1: { type: Type.STRING },
                        target2: { type: Type.STRING },
                        stopLoss: { type: Type.STRING },
                        risk: { type: Type.STRING }
                    },
                    required: ['entry', 'target1', 'stopLoss']
                },
                bearish: {
                    type: Type.OBJECT,
                    properties: {
                        entry: { type: Type.STRING },
                        target1: { type: Type.STRING },
                        target2: { type: Type.STRING },
                        stopLoss: { type: Type.STRING },
                        risk: { type: Type.STRING }
                    },
                    required: ['entry', 'target1', 'stopLoss']
                }
            },
            required: ['bullish', 'bearish']
        },
        confluenceAnalysis: {
            type: Type.OBJECT,
            properties: {
                bullishSignals: { type: Type.NUMBER },
                bearishSignals: { type: Type.NUMBER },
                neutralSignals: { type: Type.NUMBER },
                overallScore: { type: Type.NUMBER }
            },
            required: ['bullishSignals', 'bearishSignals', 'neutralSignals', 'overallScore']
        },
        riskFactors: {
            type: Type.OBJECT,
            properties: {
                factors: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ['factors']
        },
        multiTimeframe: {
            type: Type.OBJECT,
            properties: {
                daily: { type: Type.OBJECT, properties: { trend: { type: Type.STRING }, keyLevel: { type: Type.STRING }, bias: { type: Type.STRING } }, required: ['trend', 'bias'] },
                weekly: { type: Type.OBJECT, properties: { trend: { type: Type.STRING }, keyLevel: { type: Type.STRING }, bias: { type: Type.STRING } }, required: ['trend', 'bias'] },
                monthly: { type: Type.OBJECT, properties: { trend: { type: Type.STRING }, keyLevel: { type: Type.STRING }, bias: { type: Type.STRING } }, required: ['trend', 'bias'] },
            },
            required: ['daily', 'weekly', 'monthly']
        },
        narrative: {
            type: Type.OBJECT,
            properties: {
                summary: { type: Type.STRING },
                levels: { type: Type.STRING },
                patterns: { type: Type.STRING },
                triggers: { type: Type.STRING },
                invalidation: { type: Type.STRING }
            },
            required: ['summary', 'levels', 'patterns', 'triggers', 'invalidation']
        }
    },
    required: ['summaryTable', 'marketStructure', 'criticalLevels', 'indicatorMatrix', 'chartPatterns', 'tradeSetups', 'confluenceAnalysis', 'riskFactors', 'multiTimeframe', 'narrative']
};

/**
 * Type guard to validate the structure of the AI's JSON response.
 * @param data The parsed JSON data from the AI.
 * @returns True if the data conforms to the AnalysisReport type.
 * @throws An error if validation fails.
 */
function validateAnalysisReport(data: any): data is AnalysisReport {
    if (typeof data !== 'object' || data === null) return false;

    const requiredTopLevelKeys: (keyof AnalysisReport)[] = [
        'summaryTable', 'marketStructure', 'criticalLevels', 'indicatorMatrix',
        'chartPatterns', 'tradeSetups', 'confluenceAnalysis', 'riskFactors',
        'multiTimeframe', 'narrative'
    ];

    for (const key of requiredTopLevelKeys) {
        if (!(key in data)) {
            throw new Error(`The AI-generated analysis is incomplete. It's missing the '${key}' section.`);
        }
    }
    
    // Perform deeper checks on critical fields to ensure they are not empty.
    const summary = data.summaryTable;
    if (typeof summary !== 'object' || summary === null) {
        throw new Error("Validation failed: 'summaryTable' is missing or malformed.");
    }
    if (typeof summary.asset !== 'string' || summary.asset.trim() === '') {
        throw new Error("Validation failed: 'summaryTable.asset' must be a non-empty string.");
    }
    if (typeof summary.symbol !== 'string' || summary.symbol.trim() === '') {
        throw new Error("Validation failed: 'summaryTable.symbol' must be a non-empty string for live polling.");
    }
    if (!Array.isArray(data.indicatorMatrix)) {
        throw new Error("Validation failed: 'indicatorMatrix' must be an array.");
    }

    return true;
}


export const getTechnicalAnalysis = async (userInput: string, image: { mimeType: string; data: string } | null, timeframe: string): Promise<AnalysisReport> => {
    let marketData: string | null = null;
    let finalSymbol = userInput.trim();

    if (finalSymbol) {
        try {
            const resolvedSymbol = await findTickerSymbol(finalSymbol);
            marketData = await fetchMarketData(resolvedSymbol, timeframe);
            finalSymbol = resolvedSymbol; // Update with the official symbol
        } catch (err) {
            // If data fetching fails but an image is provided, we can still proceed.
            if (image) {
                console.warn(`Could not fetch data for '${finalSymbol}', proceeding with image-only analysis.`);
            } else {
                // If there's no image to fall back on, re-throw the error to the user.
                throw err;
            }
        }
    }

    const systemInstruction = `You are an elite technical analyst with 15+ years of experience. Your sole purpose is to provide a comprehensive, data-driven technical analysis based on the user's request. You must strictly adhere to the provided JSON schema for your response. Populate every field, even if it means stating "N/A" or "None identified". The analysis must be strictly technical, data-driven, and risk-aware. In the 'summaryTable', ensure the 'symbol' field contains the official ticker symbol provided in the market data. In the 'chartPatterns' section, the 'monitoredPatterns' field must always be populated with a list of common patterns like 'Double Top/Bottom', 'Head & Shoulders', 'Flags', 'Pennants', 'Triangles', and 'Rectangles', even if no primary pattern is active.`;
    
    const parts: (string | { inlineData: { mimeType: string; data: string } } | { text: string })[] = [];
    let promptText = `Analyze the following asset for the '${timeframe}' timeframe and generate a complete technical analysis report in JSON format.`;

    if (image) {
        promptText += `\n\nIMPORTANT: Prioritize the visual information from the provided chart image for your analysis. Use the market data below primarily for context (like the exact current price) and to confirm details. If there is a discrepancy between the image and the data, your visual interpretation of the chart takes precedence.`;
        parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
    }

    if (marketData) {
        promptText += `\n\nHere is the latest market data:\n${marketData}`;
    } else if (!image) {
        // This case should ideally not be hit due to form validation, but it's a safeguard.
        throw new Error("Cannot perform analysis without either a symbol or a chart image.");
    }
    
    parts.push({ text: promptText });

    try {
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: { parts: parts },
            config: {
                responseMimeType: "application/json",
                responseSchema: responseSchema,
            },
        });

        const jsonText = response.text.trim();
        let parsedData;
        
        try {
            parsedData = JSON.parse(jsonText);
        } catch (parseError) {
            console.error("Failed to parse JSON response from AI:", jsonText);
            throw new Error("The AI returned a malformed analysis. Please try again.");
        }

        if (validateAnalysisReport(parsedData)) {
            // Ensure the symbol in the report is the one we successfully fetched data for,
            // preserving its original casing from the data provider.
            if(finalSymbol && parsedData.summaryTable) {
                 parsedData.summaryTable.symbol = finalSymbol;
            }
            return parsedData;
        } else {
            // The validation function throws, so this path is unlikely, but serves as a safeguard.
            throw new Error("The AI-generated analysis did not match the required structure.");
        }

    } catch (apiError) {
        console.error("Error during Gemini API call:", apiError);
        throw new Error("The AI analysis service failed to respond. Please try again later.");
    }
};