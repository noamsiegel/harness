import { TooltipProvider } from "@/components/ui/tooltip";
import { useTheme } from "@/lib/theme";
import { Home } from "@/routes/home";
import { Review } from "@/routes/review";

// Two pages, so the path is matched directly: "/" lists artifacts, "/a/:id" opens one.
export default function App() {
  const { theme, toggle } = useTheme();
  const match = location.pathname.match(/^\/a\/([^/]+)\/?$/);
  return (
    <TooltipProvider delayDuration={400}>
      {match ? <Review id={decodeURIComponent(match[1])} theme={theme} onToggleTheme={toggle} /> : <Home theme={theme} onToggleTheme={toggle} />}
    </TooltipProvider>
  );
}
