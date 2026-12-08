/**
 * The booklet as facing pages. Each page is an SVG drawn from the same layout
 * the PDF is made from, with the same fonts; pages off screen aren't drawn.
 */
import { memo, useEffect, useRef, useState } from "react";
import type { Booklet, LaidPage } from "../booklet/layout";
import type { StoredImage } from "../platform/db";
import { storedImageUrl } from "../extract/images";

interface Props {
  booklet: Booklet;
  images: Map<string, StoredImage>;
  zoom: number;
  grayscale: boolean;
  onOpenPost?: (postId: string) => void;
}

export function BookletPreview({ booklet, images, zoom, grayscale, onOpenPost }: Props) {
  const n = booklet.pages.length;
  // Page 1 alone on the right, then pairs, then the last page alone on the left.
  const spreads: [number | null, number | null][] = [[null, 0]];
  for (let i = 1; i < n; i += 2) spreads.push([i, i + 1 < n ? i + 1 : null]);
  const pw = booklet.width * zoom;
  const ph = booklet.height * zoom;
  return (
    <div className="spreads">
      {spreads.map(([l, r]) => (
        <LazySpread key={`${l}-${r}`} width={pw * 2} height={ph}>
          <PageSlot index={l} booklet={booklet} images={images} pw={pw} ph={ph} grayscale={grayscale} onOpenPost={onOpenPost} />
          <PageSlot index={r} booklet={booklet} images={images} pw={pw} ph={ph} grayscale={grayscale} onOpenPost={onOpenPost} />
        </LazySpread>
      ))}
    </div>
  );
}

function LazySpread({ width, height, children }: { width: number; height: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className="spread" style={{ width, height }}>
      {visible ? children : null}
    </div>
  );
}

function PageSlot({
  index,
  booklet,
  images,
  pw,
  ph,
  grayscale,
  onOpenPost,
}: {
  index: number | null;
  booklet: Booklet;
  images: Map<string, StoredImage>;
  pw: number;
  ph: number;
  grayscale: boolean;
  onOpenPost?: (postId: string) => void;
}) {
  if (index === null) return <div className="page-slot empty" style={{ width: pw, height: ph }} />;
  const page = booklet.pages[index];
  const postId = page.postId;
  return (
    <div
      className={`page-slot ${page.kind}`}
      style={{ width: pw, height: ph }}
      onDoubleClick={() => postId && onOpenPost?.(postId)}
      title={postId ? "Double-click to open this post" : undefined}
    >
      <PageSvg page={page} w={booklet.width} h={booklet.height} images={images} grayscale={grayscale} />
      <span className="page-index">{index + 1}</span>
    </div>
  );
}

const PageSvg = memo(function PageSvg({
  page,
  w,
  h,
  images,
  grayscale,
}: {
  page: LaidPage;
  w: number;
  h: number;
  images: Map<string, StoredImage>;
  grayscale: boolean;
}) {
  return (
    <svg className="page-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet" role="img">
      <rect width={w} height={h} fill="#fff" />
      {page.items.map((it, i) => {
        if (it.t === "text") {
          return (
            <text
              key={i}
              x={it.x}
              y={it.y}
              fontFamily={`"${it.face.css}"`}
              fontSize={it.size}
              fill={it.color}
              textLength={it.w > 0.5 ? it.w : undefined}
              lengthAdjust="spacingAndGlyphs"
            >
              {it.text}
            </text>
          );
        }
        if (it.t === "image") {
          const img = images.get(it.url);
          if (!img) return <rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} fill="#eee" />;
          return (
            <image
              key={i}
              href={storedImageUrl(img)}
              x={it.x}
              y={it.y}
              width={it.w}
              height={it.h}
              preserveAspectRatio="none"
              style={grayscale ? { filter: "grayscale(1)" } : undefined}
            />
          );
        }
        return <line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={it.color} strokeWidth={it.width} />;
      })}
    </svg>
  );
});
