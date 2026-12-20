import { ChevronRight, Inbox } from "lucide-react";
import { useEffect, useState } from "react";
import { TopBar } from "@/components/top-bar";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Heading, Text } from "@/components/ui/typography";
import { Item, ItemContent, ItemGroup, ItemTitle } from "@/components/ui/item";
import { api, type ArtifactListEntry } from "@/lib/api";
import type { Theme } from "@/lib/theme";

export function Home({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  const [list, setList] = useState<ArtifactListEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    document.title = "Artifacts";
    api.artifacts().then((r) => setList(r.artifacts), (e: Error) => setError(e.message));
  }, []);

  return (
    <div className="flex min-h-svh flex-col">
      <TopBar theme={theme} onToggleTheme={onToggleTheme} />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-10">
        <Heading as="h1">Shared with you</Heading>
        {error && <Text as="p" tone="destructive">{error}</Text>}
        {!list && !error && <Skeleton className="h-16 w-full" />}
        {list?.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>Nothing to review</EmptyTitle>
              <EmptyDescription>When someone shares an artifact with you, its link opens it here.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {list && list.length > 0 && (
          <ItemGroup className="divide-y rounded-xl border">
            {list.map((a) => (
              <Item key={a.id} asChild>
                <a href={`/a/${encodeURIComponent(a.id)}`}>
                  <ItemContent>
                    <ItemTitle className="truncate">{a.title}</ItemTitle>
                    <Text size="caption" tone="muted" className="tabular-nums">
                      {a.items} items{a.expires_at ? `, open until ${new Date(a.expires_at).toLocaleDateString()}` : ""}
                    </Text>
                  </ItemContent>
                  <ChevronRight className="ml-auto size-4" />
                </a>
              </Item>
            ))}
          </ItemGroup>
        )}
      </main>
    </div>
  );
}
