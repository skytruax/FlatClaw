import type { ReactNode } from "react";
import Image from "next/image";
import { Maximize2 } from "lucide-react";

const illustrations = {
  work: {
    src: "/branding/flatcode.webp",
    alt: "FlatCode changes the starting index from 1 to 0 so the first item is counted. All five tests pass.",
    link: "View the change in VS Code",
  },
  coworker: {
    src: "/branding/flatcoworker.webp",
    alt: "FlatCoworker compares two bids. Bid A is $8,400 lower but excludes site cleanup.",
    link: "View the estimating workspace",
  },
  gateway: {
    src: "/branding/gateway.webp",
    alt: "FlatCode and FlatCoworker connect to the FlatClaw gateway. It routes model requests to inference and tool calls to services like Jira and Drive.",
    link: "View the administrator’s settings",
  },
};

// Intrinsic sizes reserve space before the screenshots load. The page sets only the width.
const screens = {
  work: {
    src: "/flatcode/work.webp",
    width: 2880,
    height: 1800,
    alt: "FlatCode in VS Code with passing tests on the left and a comparison of the changed files on the right.",
  },
  providers: {
    src: "/flatcode/providers.webp",
    width: 2880,
    height: 1800,
    alt: "FlatCode provider settings with FlatClaw first, followed by other model providers and a custom provider option.",
  },
  asks: {
    src: "/flatcode/asks.webp",
    width: 1600,
    height: 1000,
    alt: "FlatCode proposes a change with the buttons Allow once and Deny.",
  },
  agents: {
    src: "/flatcode/agents.webp",
    width: 1600,
    height: 1000,
    alt: "The Agent Manager shows three jobs, lines changed by each and the result of one job.",
  },
  coworker: {
    src: "/flatcode/coworker.webp",
    width: 2400,
    height: 1560,
    alt: "FlatCoworker with the shared Estimating workspace and drop area on the left, comparing two CSV bids for cleanup and equipment rental.",
  },
  gateway: {
    src: "/flatcode/gateway.webp",
    width: 2304,
    height: 1544,
    alt: "Portal gateway settings for one person: models, OpenClaw services, shared workspaces, a weekly token limit, instructions and device keys.",
  },
};

export function AppScreenshot({ screen }: { screen: keyof typeof screens }) {
  const { src, width, height, alt } = screens[screen];
  return (
    <a href={src} className="block rounded-xl cursor-zoom-in">
      <span className="sr-only">View full size: </span>
      <Image src={src} width={width} height={height} alt={alt}
        className="block w-full h-auto rounded-xl ring-1 ring-[hsl(var(--brand-accent))/0.25] shadow-lg" />
    </a>
  );
}

export function ProductArt({ screen, thumbnail = false }: {
  screen: keyof typeof illustrations;
  thumbnail?: boolean;
}) {
  const { src, alt, link } = illustrations[screen];
  const image = (
    <Image
      src={src}
      width={1600}
      height={1080}
      alt={thumbnail ? "" : alt}
      preload={!thumbnail && screen !== "gateway"}
      className={`block w-full h-auto ${thumbnail ? "" : "rounded-2xl shadow-xl ring-1 ring-sky-300/25"}`}
    />
  );

  if (thumbnail) return image;
  return (
    <a href={screens[screen].src} className="group block rounded-2xl cursor-zoom-in">
      {image}
      <span className="mt-4 flex items-center justify-center gap-2 text-sm font-medium text-sky-100 group-hover:underline underline-offset-4">
        <Maximize2 size={15} aria-hidden="true" />{link}
      </span>
    </a>
  );
}

export function AppHero({
  eyebrow,
  title,
  lede,
  screen,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lede: ReactNode;
  screen: "work" | "coworker";
  children: ReactNode;
}) {
  return (
    <div
      className="bg-[hsl(var(--brand-primary))] text-[hsl(var(--brand-accent-fg))]"
      style={{
        backgroundImage:
          "radial-gradient(ellipse at top right, hsl(var(--brand-accent)/0.22), transparent 60%), radial-gradient(ellipse at bottom left, hsl(var(--brand-accent-deep)/0.18), transparent 55%)",
      }}
    >
      <div className="mx-auto max-w-6xl px-5 py-12 md:py-20 grid items-center gap-9 lg:grid-cols-2 lg:gap-12">
        <div>
          <div className="text-xs font-semibold uppercase tracking-widest text-sky-300 mb-4">{eyebrow}</div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.1] text-balance">
            {title}
          </h1>
          <p className="mt-5 text-base md:text-lg max-w-3xl leading-relaxed text-white/90">{lede}</p>
          {children}
        </div>
        <ProductArt screen={screen} />
      </div>
    </div>
  );
}
