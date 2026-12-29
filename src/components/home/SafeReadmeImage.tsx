import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Image, type ImageLoadEventData } from 'expo-image';
import type { CustomBlockRenderer } from '@native-html/render';
import { useContentWidth } from '@native-html/render';

import { normalizeGithubReadmeImageUrl } from '@/utils/readme-images';
import { REFERENCE_THEME } from '@/constants/theme';

const MAX_IMAGE_HEIGHT = 360;
const DEFAULT_ASPECT_RATIO = 16 / 9;

type SafeReadmeImageProps = {
  alt: string;
  maximumWidth: number;
  onDiscard?: () => void;
  url: string;
};

export function SafeReadmeImage(props: SafeReadmeImageProps) {
  const url=normalizeGithubReadmeImageUrl(props.url);
  return <ReadmeImageSource key={url} {...props} url={url}/>;
}

function ReadmeImageSource({
  alt,
  maximumWidth,
  onDiscard,
  url,
}: SafeReadmeImageProps) {
  const [aspectRatio, setAspectRatio] = useState(DEFAULT_ASPECT_RATIO);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const boundedWidth = Math.max(1, maximumWidth);
  const height = Math.min(MAX_IMAGE_HEIGHT, Math.max(120, boundedWidth / aspectRatio));

  if (failed) {
    return (
      <View accessibilityRole="text" style={[styles.fallback, { width: boundedWidth }]}>
        <Text style={styles.fallbackText}>
          {alt ? `Image unavailable: ${alt}` : 'README image unavailable'}
        </Text>
      </View>
    );
  }

  const handleLoad = (event: ImageLoadEventData) => {
    const { width, height: sourceHeight } = event.source;
    // Unlabelled status strips often use opaque CDN URLs.
    if (onDiscard && width > 0 && sourceHeight > 0 && (width < 120 || sourceHeight < 72 || width / sourceHeight > 6)) {
      onDiscard();
      return;
    }
    if (width > 0 && sourceHeight > 0) setAspectRatio(width / sourceHeight);
    setLoading(false);
  };

  return (
    <View
      accessible
      accessibilityLabel={alt || 'README image'}
      accessibilityRole="image"
      style={[styles.container, { height, width: boundedWidth }]}
    >
      <Image
        cachePolicy="memory-disk"
        priority="high"
        loading="lazy"
        contentFit="contain"
        onError={() => {
          if (onDiscard) return onDiscard();
          setFailed(true);
          setLoading(false);
        }}
        onLoad={handleLoad}
        recyclingKey={url}
        source={{ uri: url }}
        style={StyleSheet.absoluteFill}
        transition={150}
      />
      {loading ? (
        <View pointerEvents="none" style={styles.loading}>
          <ActivityIndicator color={REFERENCE_THEME.accentLight} size="small" />
        </View>
      ) : null}
    </View>
  );
}

export const SafeReadmeImageRenderer: CustomBlockRenderer = ({ tnode }) => {
  const contentWidth = useContentWidth();
  const source = tnode.attributes.src ?? '';
  if (!source) return null;

  return (
    <SafeReadmeImage
      alt={tnode.attributes.alt ?? ''}
      key={source}
      maximumWidth={contentWidth}
      url={source}
    />
  );
};

const styles = StyleSheet.create({
  container: {
    alignSelf: 'center',
    marginVertical: 10,
    overflow: 'hidden',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.10)',
    backgroundColor: 'rgba(255,255,255,0.035)',
  },
  loading: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(20,24,21,0.78)',
  },
  fallback: {
    minHeight: 54,
    alignSelf: 'center',
    justifyContent: 'center',
    marginVertical: 10,
    padding: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  fallbackText: {
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Regular',
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
});
