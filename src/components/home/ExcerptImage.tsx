import { Image } from 'expo-image';
import { useState } from 'react';
import type { ReadmeMediaImage } from '../../../backend/contracts/readmeMedia.v2';

export function ExcerptImage({ poster, height }: { poster: ReadmeMediaImage; height: number }) {
  const [failed, setFailed] = useState<string>();
  if (failed === poster.url) return null;
  return (
    <Image
      source={{ uri: poster.url }}
      accessibilityLabel={poster.alt || 'Repository preview'}
      recyclingKey={poster.url}
      cachePolicy="memory-disk"
      contentFit="contain"
      loading="lazy"
      onError={() => setFailed(poster.url)}
      style={{ width: '100%', height, borderRadius: 10, marginBottom: 8 }}
    />
  );
}
