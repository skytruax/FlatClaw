"use client";

import Image from "next/image";
import { ArrowUpRight, Maximize2, X } from "lucide-react";
import { useRef } from "react";

export function Screenshot({ src, alt, caption, width, height, preload = false }: {
  src: string;
  alt: string;
  caption: string;
  width: number;
  height: number;
  preload?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <a href={src} aria-haspopup="dialog" className="group relative block cursor-zoom-in rounded-xl bg-white shadow-lg ring-1 ring-slate-300/80"
        onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !dialog.current?.showModal) return;
          event.preventDefault();
          dialog.current.showModal();
        }}>
        <Image src={src} width={width} height={height} alt={alt} preload={preload} className="w-full rounded-xl" />
        <span className="absolute -bottom-2 -right-1 rounded-lg bg-slate-800 p-2 text-white shadow-sm group-hover:bg-sky-800">
          <Maximize2 size={16} aria-hidden="true" /><span className="sr-only">Enlarge screenshot</span>
        </span>
      </a>
      <dialog ref={dialog} aria-label={caption} className="m-auto w-[96vw] overflow-auto rounded-xl bg-white text-slate-900 shadow-2xl backdrop:bg-slate-950/85"
        style={{ maxWidth: `min(${width / 2}px, ${80 * width / height}dvh)` }}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className="flex items-center gap-3 px-4 py-2 text-sm">
          <strong className="hidden sm:block">{caption}</strong>
          <a href={src} target="_blank" rel="noreferrer" className="ml-auto inline-flex shrink-0 items-center gap-1 text-sky-800 underline">Full resolution <ArrowUpRight size={15} aria-hidden="true" /></a>
          <button type="button" aria-label="Close screenshot" className="cursor-pointer rounded-lg p-2 hover:bg-slate-100" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </div>
        <div className="overflow-auto border-t border-slate-200">
          <Image src={src} width={width} height={height} alt={alt} style={{ minWidth: Math.min(width / 2, 860) }} className="w-full max-w-none" />
        </div>
      </dialog>
    </>
  );
}
