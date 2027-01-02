import { Link } from 'react-router-dom';

export function SmartSiteNotice() {
  if (import.meta.env.VITE_FOLIO_SMART_SITE !== '1') return null;
  return (
    <div className="smart-site-notice">
      <strong>Folio Smart</strong>
      <span>Changes here also affect your records on fin.gururajhr.in.</span>
    </div>
  );
}
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/"
      className={compact ? 'brand mobile-only' : 'brand'}
      aria-label={compact ? 'Folio overview' : 'Folio'}
    >
      {!compact && (
        <span className="brand-symbol">
          f<span>·</span>
        </span>
      )}
      <span>
        folio<span className="brand-dot">.</span>
      </span>
    </Link>
  );
}
