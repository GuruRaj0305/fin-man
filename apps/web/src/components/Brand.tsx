import { Link } from 'react-router-dom';

export const productName: string = import.meta.env.VITE_PRODUCT_NAME;
const site = 'https://foliosmart.app';

export function SmartSiteNotice() {
  if (
    import.meta.env.VITE_FOLIO_SMART_SITE !== '1' ||
    location.protocol !== 'https:' ||
    location.origin === site
  )
    return null;
  return (
    <div className="smart-site-notice">
      <strong>Folio Smart has moved.</strong>
      <a href={site}>Continue at foliosmart.app</a>
    </div>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/"
      className={compact ? 'brand mobile-only' : 'brand'}
      aria-label={compact ? productName + ' overview' : productName}
    >
      {!compact && (
        <span className="brand-symbol">
          f<span>·</span>
        </span>
      )}
      <span>
        {productName.toLowerCase()}
        <span className="brand-dot">.</span>
      </span>
    </Link>
  );
}
