import type { ComponentPropsWithoutRef, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// Local semantic roles keep feature composition independent of typography and palette utilities.
type TextTag = "span" | "p" | "div" | "dt" | "dd" | "q" | "pre";
type TextProps = {
  as?: TextTag;
  tone?: "default" | "muted" | "destructive";
  size?: "body" | "caption";
  weight?: "normal" | "medium" | "semibold";
  mono?: boolean;
} & HTMLAttributes<HTMLElement>;

export function Text({ as: Comp = "span", tone = "default", size = "body", weight = "normal", mono = false, className, ...props }: TextProps) {
  return <Comp data-slot="text" className={cn(
    size === "caption" ? "text-xs" : "text-sm",
    tone === "muted" ? "text-muted-foreground" : tone === "destructive" ? "text-destructive" : "text-foreground",
    weight === "semibold" ? "font-semibold" : weight === "medium" ? "font-medium" : "font-normal",
    mono && "font-mono", className,
  )} {...props} />;
}

export function Heading({ as: Comp = "h2", className, ...props }: { as?: "h1" | "h2" | "h3" } & ComponentPropsWithoutRef<"h2">) {
  return <Comp data-slot="heading" className={cn("text-lg font-semibold tracking-tight text-foreground", className)} {...props} />;
}
