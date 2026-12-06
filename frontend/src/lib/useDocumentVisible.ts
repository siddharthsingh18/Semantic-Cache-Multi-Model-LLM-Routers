import { useEffect, useState } from "react";

export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof document === "undefined") {
      return true;
    }
    return !document.hidden;
  });

  useEffect(() => {
    const handleChange = () => {
      setVisible(!document.hidden);
    };

    document.addEventListener("visibilitychange", handleChange);
    return () => {
      document.removeEventListener("visibilitychange", handleChange);
    };
  }, []);

  return visible;
}
