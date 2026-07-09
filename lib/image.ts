// Amazon's m.media-amazon.com CDN resizes on the URL itself. For grid
// thumbnails, request the "._SL400_" size: replace an existing size modifier
// (e.g. "._AC_SL1500_.jpg") or insert one before the extension.
export function thumbUrl(url: string): string {
  if (!url) return url;
  const ext = /\.(jpe?g|png)$/i;
  const withModifier = /\._[A-Za-z0-9_]+_\.(jpe?g|png)$/i;
  if (withModifier.test(url)) {
    return url.replace(withModifier, "._SL400_.$1");
  }
  return url.replace(ext, "._SL400_.$1");
}
