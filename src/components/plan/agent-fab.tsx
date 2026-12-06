import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { useLocation } from "@tanstack/react-router";
import { usePlan } from "@/components/plan/provider";
import { TextExpenseChat } from "@/components/plan/text-expense-chat";

/**
 * Bolinha do agente, visível em todas as telas (menos na própria página
 * do Agente, onde o chat já está aberto).
 *
 * - Toque abre o chat; arrastar move a bolinha pela tela (a posição fica
 *   salva por usuário).
 * - O X tira a bolinha da tela; ela volta pela página do Agente, no botão
 *   "Mostrar a bolinha do agente".
 */
const EVENT = "grana:agent-fab-changed";

export type AgentFabState = { x: number | null; y: number | null; hidden: boolean };

const DEFAULT_STATE: AgentFabState = { x: null, y: null, hidden: false };

function storageKey(userId: string) {
  return `grana:agent-fab:${userId}`;
}

export function loadAgentFabState(userId: string): AgentFabState {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_STATE;
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<AgentFabState>;
    return {
      x: typeof parsed.x === "number" ? parsed.x : null,
      y: typeof parsed.y === "number" ? parsed.y : null,
      hidden: parsed.hidden === true,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function saveAgentFabState(userId: string, state: AgentFabState) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(state));
  } catch {
    // Sem armazenamento: a preferência vale só para a sessão.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function showAgentFab(userId: string) {
  saveAgentFabState(userId, { ...loadAgentFabState(userId), hidden: false });
}

export function AgentFab() {
  const p = usePlan();
  const userId = p.user?.id ?? "guest";
  const pathname = useLocation({ select: (l) => l.pathname });
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<AgentFabState>(() => loadAgentFabState(userId));
  const drag = useRef<{ startX: number; startY: number; baseX: number; baseY: number; moved: boolean } | null>(null);

  useEffect(() => {
    setState(loadAgentFabState(userId));
  }, [userId]);

  useEffect(() => {
    const reload = () => setState(loadAgentFabState(userId));
    window.addEventListener(EVENT, reload);
    return () => window.removeEventListener(EVENT, reload);
  }, [userId]);

  function persist(next: AgentFabState) {
    setState(next);
    saveAgentFabState(userId, next);
  }

  function clamp(x: number, y: number) {
    const maxX = Math.max(8, window.innerWidth - 64);
    const maxY = Math.max(8, window.innerHeight - 80);
    return { x: Math.min(Math.max(8, x), maxX), y: Math.min(Math.max(8, y), maxY) };
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseX: state.x ?? rect.left,
      baseY: state.y ?? rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 8) return;
    d.moved = true;
    const { x, y } = clamp(d.baseX + dx, d.baseY + dy);
    setState((s) => ({ ...s, x, y }));
  }

  function onPointerUp() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      persist({ ...state, x: state.x, y: state.y });
    } else {
      setOpen((o) => !o);
    }
  }

  if (state.hidden || pathname === "/agente") return null;

  const style =
    state.x !== null && state.y !== null
      ? { left: state.x, top: state.y, bottom: "auto" as const }
      : undefined;

  return (
    <>
      <div className="agent-fab-wrap" style={style}>
        <button
          type="button"
          className="agent-fab"
          aria-label={open ? "Fechar agente" : "Abrir agente"}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          <Sparkles size={24} />
        </button>
        <button
          type="button"
          className="agent-fab-hide"
          aria-label="Tirar a bolinha do agente da tela"
          onClick={() => persist({ ...state, hidden: true })}
        >
          <X size={12} />
        </button>
      </div>
      {open && (
        <div className="agent-fab-panel" role="dialog" aria-label="Agente">
          <button
            type="button"
            className="agent-fab-panel-close"
            aria-label="Fechar o chat do agente"
            onClick={() => setOpen(false)}
          >
            <X size={18} />
          </button>
          <TextExpenseChat />
        </div>
      )}
    </>
  );
}
