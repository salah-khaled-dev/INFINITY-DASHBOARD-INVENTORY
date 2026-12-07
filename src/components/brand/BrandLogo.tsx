import { BRAND_IDENTITY } from '../../brand/brandConfig';

interface BrandLogoProps {
  size?: number;
  variant?: 'framed' | 'plain';
  className?: string;
}

/**
 * Renders the exact official INFINITY BRIGHT logo without any modification,
 * distortion, cropping, or color alteration. Proportions are strictly preserved (1:1).
 */
export function BrandLogo({
  size = 44,
  variant = 'framed',
  className = '',
}: BrandLogoProps) {
  const imageEl = (
    <img
      src={BRAND_IDENTITY.logoPath}
      alt={BRAND_IDENTITY.brandName}
      width={BRAND_IDENTITY.logoWidth}
      height={BRAND_IDENTITY.logoHeight}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
      }}
      draggable={false}
    />
  );

  if (variant === 'plain') {
    return <div className={`inline-flex items-center justify-center shrink-0 ${className}`}>{imageEl}</div>;
  }

  // Dark corporate frame ensures maximum contrast for the exact #FBE90A logo
  // on both digital surfaces and printed white A4 paper without altering the logo itself.
  const pad = Math.max(6, Math.round(size * 0.18));
  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 rounded-xl bg-[#0F172A] border border-slate-800 ${className}`}
      style={{ padding: `${pad}px` }}
    >
      {imageEl}
    </div>
  );
}
