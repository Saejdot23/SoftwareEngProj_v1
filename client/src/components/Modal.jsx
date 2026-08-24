import React, { useEffect } from "react";
import { X } from "lucide-react";

/** Centred overlay dialog. Escape closes; clicking the backdrop closes. */
export const Modal = ({ title, subtitle, onClose, children, footer, maxWidth = "max-w-lg" }) => {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-8">
      <div
        className="absolute inset-0 bg-dark-950/80 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`glass-panel relative w-full ${maxWidth} rounded-3xl shadow-2xl animate-fade-in max-h-full flex flex-col`}
      >
        <header className="flex items-start justify-between gap-4 p-6 pb-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white leading-tight">{title}</h2>
            {subtitle && <p className="text-sm text-dark-400 mt-1">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-xl border border-dark-800 text-dark-400 hover:text-white hover:bg-dark-800 transition-all active:scale-95 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="px-6 pb-2 overflow-y-auto">{children}</div>

        {footer && (
          <footer className="p-6 pt-4 flex flex-col sm:flex-row gap-3 shrink-0">{footer}</footer>
        )}
      </div>
    </div>
  );
};

export default Modal;
