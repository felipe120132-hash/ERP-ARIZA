import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";
import { Button } from "@/components/ui/button";

export default function ThemeToggle({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro";

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      aria-pressed={isDark}
      className={`theme-toggle-btn ${compact ? "compact" : ""} ${className}`.trim()}
    >
      {isDark ? <Sun size={15} /> : <Moon size={15} />}
      {!compact && <span>{isDark ? "Modo claro" : "Modo oscuro"}</span>}
    </Button>
  );
}
