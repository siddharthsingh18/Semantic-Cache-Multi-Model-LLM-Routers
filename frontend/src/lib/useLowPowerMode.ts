import { useEffect, useState } from "react";

interface NetworkInformationLike extends EventTarget {
  saveData?: boolean;
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

interface NavigatorWithPowerApis extends Navigator {
  connection?: NetworkInformationLike;
  getBattery?: () => Promise<BatteryManagerLike>;
}

const LOW_BATTERY_THRESHOLD = 0.2;

function readLowPowerOverride(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return document.documentElement.dataset.powerSaver === "true";
}

function readReducedData(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-data: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Detects browser battery-saver / reduced-data / low-power signals (`saveData`,
 * `prefers-reduced-data`, low discharging battery, or explicit `data-power-saver="true"`).
 */
export function useLowPowerMode(): boolean {
  const [lowPower, setLowPower] = useState<boolean>(() => {
    if (typeof navigator === "undefined") {
      return readReducedData() || readLowPowerOverride();
    }
    const nav = navigator as NavigatorWithPowerApis;
    return Boolean(nav.connection?.saveData) || readReducedData() || readLowPowerOverride();
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return;
    }

    let disposed = false;
    const nav = navigator as NavigatorWithPowerApis;
    let batteryRef: BatteryManagerLike | null = null;

    const recompute = () => {
      if (disposed) return;
      const saveData = Boolean(nav.connection?.saveData);
      const reducedData = readReducedData();
      const batteryLow =
        batteryRef !== null && !batteryRef.charging && batteryRef.level <= LOW_BATTERY_THRESHOLD;
      const override = readLowPowerOverride();
      setLowPower(saveData || reducedData || batteryLow || override);
    };

    const connection = nav.connection;
    connection?.addEventListener("change", recompute);
    const rdMedia =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-data: reduce)")
        : null;
    if (
      rdMedia &&
      typeof (rdMedia as { addEventListener?: unknown }).addEventListener === "function"
    ) {
      rdMedia.addEventListener("change", recompute);
    }

    const onCustomPowerEvent = () => {
      recompute();
    };
    window.addEventListener("llm-gateway:power-mode", onCustomPowerEvent);

    const observer =
      typeof MutationObserver !== "undefined" && typeof document !== "undefined"
        ? new MutationObserver(recompute)
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-power-saver"],
    });

    if (typeof nav.getBattery === "function") {
      void nav
        .getBattery()
        .then((battery) => {
          if (disposed) return;
          batteryRef = battery;
          battery.addEventListener("chargingchange", recompute);
          battery.addEventListener("levelchange", recompute);
          recompute();
        })
        .catch(() => {
          // Battery API denied or unavailable; keep saveData + override signals.
        });
    }

    recompute();

    return () => {
      disposed = true;
      connection?.removeEventListener("change", recompute);
      if (
        rdMedia &&
        typeof (rdMedia as { removeEventListener?: unknown }).removeEventListener === "function"
      ) {
        rdMedia.removeEventListener("change", recompute);
      }
      window.removeEventListener("llm-gateway:power-mode", onCustomPowerEvent);
      observer?.disconnect();
      if (batteryRef) {
        batteryRef.removeEventListener("chargingchange", recompute);
        batteryRef.removeEventListener("levelchange", recompute);
      }
    };
  }, []);

  return lowPower;
}
