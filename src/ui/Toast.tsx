import { useEffect } from "react";
import { useStore } from "../store";

export function Toast() {
  const notice = useStore((s) => s.notice);
  const setUi = useStore((s) => s.setUi);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setUi({ notice: null }), 5000);
    return () => clearTimeout(t);
  }, [notice, setUi]);
  if (!notice) return null;
  return (
    <div className="toast" role="status" onClick={() => setUi({ notice: null })}>
      {notice}
    </div>
  );
}
