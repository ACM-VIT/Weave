import { Image } from 'expo-image';
import { useState } from 'react';
import type { ReadmeMediaImage } from '../../../backend/contracts/readmeMedia.v2';

export function ExcerptImage({ poster, height, onReady }: { poster: ReadmeMediaImage; height: number; onReady?: (url: string) => void }) {
  const [loaded, setLoaded] = useState<string>();
  const visible = loaded === poster.url;
  return (
    <Image
      source={{ uri: poster.url }}
      accessibilityLabel={poster.alt || 'Repository preview'}
      recyclingKey={poster.url}
      cachePolicy="memory-disk"
      contentFit="contain"
      onLoad={({ source }) => {
        if (source.width < 120 || source.height < 72 || source.width / source.height > 6) return;
        setLoaded(poster.url);
        onReady?.(poster.url);
      }}
      style={[{ width: '100%', height, borderRadius: 10, marginBottom: 8 },
        !visible && { position: 'absolute', opacity: 0 }]}
    />
  );
}
