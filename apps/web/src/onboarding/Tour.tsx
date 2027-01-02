import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';

const stops = [
  {
    target: 'navigation',
    title: 'Find your way around',
    description:
      'Use the sidebar to open accounts, cards, loans and planning tools. Overview brings you back here.',
    phone:
      'Use the bottom bar for everyday tasks. Tap More for loans, investments and planning. Tap Folio to come back here.',
  },
  {
    target: 'quick',
    title: 'Quick add',
    description:
      'Record income, an expense or a transfer from any page. Choose an account and check the details before saving.',
    phone:
      'Tap the plus button, enter an amount and choose where the money came from or went. Review the details before saving.',
  },
  {
    target: 'month',
    title: 'Choose a month',
    description:
      'Use the arrows to move one month at a time. Select the month name to jump to another year or return to this month.',
  },
  {
    target: 'transactions',
    title: 'Find a transaction',
    description:
      'Open Transactions to search your activity, filter by account or category, and correct a saved entry.',
    phone:
      'Tap Activity to search your transactions, filter by account or category, and correct a saved entry.',
  },
  {
    target: 'profile',
    title: 'Profile and Settings',
    description:
      'Open your initials to edit your profile or sign out. In Settings you can change your currency, edit interests and replay this tour.',
  },
];

export function Tour({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  const modal = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = stops[index];
  const last = index === stops.length - 1;

  useLayoutEffect(() => {
    const dialog = modal.current!;
    const scroll = window.scrollY;
    dialog.showModal();
    window.scrollTo(0, 0);
    return () => {
      dialog.close();
      window.scrollTo(0, scroll);
    };
  }, []);

  useLayoutEffect(() => {
    const box = card.current!;
    const ring = focus.current!;
    const targets = document.querySelectorAll<HTMLElement>('[data-tour="' + stop.target + '"]');
    function position() {
      setMobile(matchMedia('(max-width: 760px)').matches);
      window.scrollTo(0, 0);
      const element = Array.from(targets).find(
        (el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible',
      );
      const w = modal.current!.clientWidth;
      const h = modal.current!.clientHeight;
      const pad = 14;
      box.style.maxHeight = '';
      let x = (w - box.offsetWidth) / 2;
      let y = (h - box.offsetHeight) / 2;
      ring.hidden = !element;
      if (element) {
        let rect = element.getBoundingClientRect();
        if (stop.target === 'month' && rect.bottom > h - 85) {
          // Keep the picker between the header and bottom navigation in landscape.
          window.scrollTo(0, Math.max(0, rect.top - 78));
          rect = element.getBoundingClientRect();
        }
        Object.assign(ring.style, {
          left: rect.left - 4 + 'px',
          top: rect.top - 4 + 'px',
          width: rect.width + 8 + 'px',
          height: rect.height + 8 + 'px',
        });
        const fitsRight = rect.right + box.offsetWidth + 40 < w;
        if (fitsRight || rect.left > box.offsetWidth + 40) {
          x = fitsRight ? rect.right + 22 : rect.left - box.offsetWidth - 22;
          y = rect.top + (rect.height - box.offsetHeight) / 2;
        } else {
          const room = Math.max(rect.top, h - rect.bottom);
          box.style.maxHeight = Math.max(0, room - pad - 20) + 'px';
          x = rect.left + (rect.width - box.offsetWidth) / 2;
          y = rect.top > h - rect.bottom ? rect.top - box.offsetHeight - 20 : rect.bottom + 20;
        }
      }
      box.style.left = Math.max(pad, Math.min(x, w - box.offsetWidth - pad)) + 'px';
      box.style.top = Math.max(pad, Math.min(y, h - box.offsetHeight - pad)) + 'px';
    }
    box.scrollTop = 0;
    position();
    heading.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(box);
    targets.forEach((el) => observer.observe(el));
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [stop]);

  return (
    <dialog
      ref={modal}
      className="welcome-tour"
      aria-labelledby="tour-heading"
      aria-describedby="tour-details"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div ref={focus} className="tour-highlight" aria-hidden="true" />
      <div ref={card} className="tour-card">
        <div className="tour-header">
          <span className="eyebrow">
            Folio tour · {index + 1} of {stops.length}
          </span>
          <button className="text-btn" onClick={onClose}>
            Skip tour
          </button>
        </div>
        <h2 ref={heading} id="tour-heading" tabIndex={-1}>
          {stop.title}
        </h2>
        <p id="tour-details">{mobile && stop.phone ? stop.phone : stop.description}</p>
        <div className="tour-actions">
          {index > 0 && (
            <button className="btn secondary" onClick={() => setIndex(index - 1)}>
              <ArrowLeft size={16} />
              Back
            </button>
          )}
          <button className="btn primary" onClick={() => (last ? onClose() : setIndex(index + 1))}>
            {last ? (
              <>
                Done <Check size={17} />
              </>
            ) : (
              <>
                Next <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </div>
    </dialog>
  );
}
