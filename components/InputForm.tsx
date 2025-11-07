import React, { useState, useRef, useEffect } from 'react';
import { UploadIcon, SearchIcon } from './icons/Icons';

interface InputFormProps {
  onAnalysisRequest: (symbol: string, image: { mimeType: string; data: string } | null, timeframe: string) => void;
  isLoading: boolean;
}

const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result.split(',')[1]);
      } else {
        reject(new Error("Failed to convert blob to base64"));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

export const InputForm: React.FC<InputFormProps> = ({ onAnalysisRequest, isLoading }) => {
  const [symbol, setSymbol] = useState('');
  const [image, setImage] = useState<{ file: File; preview: string } | null>(null);
  const [timeframe, setTimeframe] = useState('Daily');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Effect to clean up the object URL for the image preview to prevent memory leaks.
  useEffect(() => {
    // This function will be called when the component unmounts or when the image state changes.
    return () => {
        if (image?.preview) {
            URL.revokeObjectURL(image.preview);
        }
    };
  }, [image]);


  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    
    // Only update if a file is actually selected.
    // This prevents clearing the image if the user cancels the dialog.
    if (file) {
      // If there's an existing image, revoke its URL before setting the new one.
      if (image?.preview) {
          URL.revokeObjectURL(image.preview);
      }
      setImage({ file, preview: URL.createObjectURL(file) });
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!symbol && !image) {
      alert('Please provide a symbol or upload a chart image.');
      return;
    }
    
    let imagePayload: { mimeType: string; data: string } | null = null;
    if (image) {
      const base64Data = await blobToBase64(image.file);
      imagePayload = { mimeType: image.file.type, data: base64Data };
    }

    onAnalysisRequest(symbol, imagePayload, timeframe);
  };

  return (
    <div className="bg-gray-800 p-6 rounded-lg shadow-lg border border-gray-700">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label htmlFor="symbol" className="block text-sm font-medium text-gray-400 mb-1">
              Stock/Index/Commodity Name or Ticker
            </label>
            <div className="relative">
              <input
                type="text"
                id="symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="e.g., Apple, Reliance Industries, NIFTY 50"
                className="w-full bg-gray-900 border border-gray-600 rounded-md py-2 pl-4 pr-10 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                disabled={isLoading}
                autoComplete="off"
              />
              <SearchIcon className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-500" />
            </div>
             <p className="text-xs text-gray-500 mt-1">For specific markets, use suffixes (e.g., RELIANCE.NS for NSE).</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-400 mb-1">
              Or Upload a Chart Image
            </label>
            <div className="flex items-center space-x-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-grow flex items-center justify-center bg-gray-700 hover:bg-gray-600 border border-gray-600 rounded-md py-2 px-4 transition-colors duration-200"
                disabled={isLoading}
              >
                <UploadIcon className="h-5 w-5 mr-2" />
                <span>{image ? 'Change Image' : 'Select Image'}</span>
              </button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                className="hidden"
                accept="image/*"
                disabled={isLoading}
              />
              {image && (
                <div className="relative group">
                    <img src={image.preview} alt="Chart preview" className="h-10 w-16 object-cover rounded-md" />
                    <button type="button" onClick={() => setImage(null)} className="absolute -top-2 -right-2 bg-red-500 rounded-full h-5 w-5 text-white text-xs opacity-0 group-hover:opacity-100 transition-opacity">&times;</button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-400 mb-2">
            Preferred Timeframe
          </label>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {['Intraday', 'Daily', 'Weekly', 'Monthly'].map((tf) => (
              <div key={tf} className="flex items-center">
                <input
                  type="radio"
                  id={`timeframe-${tf.toLowerCase()}`}
                  name="timeframe"
                  value={tf}
                  checked={timeframe === tf}
                  onChange={() => setTimeframe(tf)}
                  disabled={isLoading}
                  className="h-4 w-4 bg-gray-900 border-gray-600 text-blue-500 focus:ring-2 focus:ring-blue-500"
                />
                <label htmlFor={`timeframe-${tf.toLowerCase()}`} className="ml-2 block text-sm font-medium text-gray-300">
                  {tf}
                </label>
              </div>
            ))}
          </div>
        </div>
        <button
          type="submit"
          disabled={isLoading || (!symbol && !image)}
          className="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-4 rounded-md transition-all duration-200 disabled:bg-gray-600 disabled:cursor-not-allowed flex items-center justify-center"
        >
          {isLoading ? (
            <>
              <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
              Analyzing...
            </>
          ) : (
            'Analyze Asset'
          )}
        </button>
      </form>
    </div>
  );
};