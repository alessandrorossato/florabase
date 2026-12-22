import { useEffect, useState } from "react";

import { localDay } from "../schedule/state";

/** The device's calendar day; it changes on its own at local midnight, without network polling. */
export function useLocalDay(): string {
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setDay(localDay());
    }, 30000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return day;
}
