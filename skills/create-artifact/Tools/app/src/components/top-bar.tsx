import { Layers, Moon, Sun, Type, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Heading, Text as BodyText } from "@/components/ui/typography";
import type { Theme } from "@/lib/theme";
import { useTextSize, textSizeValue } from "@/lib/appearance";
import type { TextSize } from "../../sdk/protocol";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function TopBar({ title, email, theme, onToggleTheme, children, defaultTextSize = 14 }: {
  title?: string;
  email?: string;
  theme: Theme;
  onToggleTheme: () => void;
  children?: ReactNode;
  defaultTextSize?: TextSize;
}) {
  const { textSize, changeTextSize } = useTextSize(defaultTextSize);
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-3 border-b bg-background px-4 py-2">
      <Button variant="ghost" asChild>
        <a href="/">
          <Layers data-icon="inline-start" />
          Artifacts
        </a>
      </Button>
      {title && (
        <>
          <BodyText tone="muted" aria-hidden="true">/</BodyText>
          <div className="min-w-0" title={title}><Heading as="h1" className="truncate">{title}</Heading></div>
        </>
      )}
      <div className="ml-auto flex items-center gap-4">
        {children}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" aria-label="Account and appearance"><UserRound />Account</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {email && <><DropdownMenuLabel>{email}</DropdownMenuLabel><DropdownMenuSeparator /></>}
            <DropdownMenuLabel className="flex items-center gap-2"><Type />Text size</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={String(textSize)} onValueChange={(raw) => {
              const value = textSizeValue(Number(raw)); if (value) changeTextSize(value);
            }}>
              <DropdownMenuRadioItem value="14">Small (14px)</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="16">Default (16px)</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="18">Large (18px)</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="20">Larger (20px)</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onToggleTheme}>{theme === "dark" ? <Sun /> : <Moon />}{theme === "dark" ? "Use light theme" : "Use dark theme"}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
