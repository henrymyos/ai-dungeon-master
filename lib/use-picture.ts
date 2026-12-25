import { useEffect, useState } from "react";
import { PICTURE_HOST } from "@/lib/pictures";

const RETRY_MS = 20_000;
const MAX_TRIES = 6;

/** Loading state for an <img> that may be refused by Pollinations' limit: it is asked for
 *  again for about two minutes. Give the img `key={tries}`, so each try is a new request. */
export function usePicture(src: string | null) {
  const [status, setStatus] = useState<"loading" | "waiting" | "loaded" | "failed">("loading");
  const [tries, setTries] = useState(1);
  useEffect(() => {
    if (status !== "waiting") return;
    const timer = setTimeout(() => {
      setTries((n) => n + 1);
      setStatus("loading");
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [status]);
  return {
    status,
    tries,
    onLoad: () => setStatus("loaded"),
    onError: () => setStatus(src?.startsWith(PICTURE_HOST) && tries < MAX_TRIES ? "waiting" : "failed"),
  };
}
