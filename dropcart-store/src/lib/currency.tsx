import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

type CurrencyDisplay = { country: string; currency: string; rate: number };
const CurrencyContext = createContext<CurrencyDisplay>({ country: "IN", currency: "INR", rate: 1 });

const localeCountry = () => {
  const locale = navigator.language || "en-IN";
  return locale.split("-")[1]?.toUpperCase() ?? "IN";
};

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [display, setDisplay] = useState<CurrencyDisplay>(() => ({ country: localeCountry(), currency: "INR", rate: 1 }));
  useEffect(() => {
    let active = true;
    fetch("/api/currency-display", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Currency settings request failed (${response.status})`);
        return response.json() as Promise<CurrencyDisplay>;
      })
      .then((result) => {
        if (active && /^[A-Z]{3}$/.test(result.currency) && Number.isFinite(result.rate) && result.rate > 0) setDisplay(result);
      })
      .catch((error: unknown) => console.error("Unable to load visitor currency settings", error));
    return () => { active = false; };
  }, []);

  const value = useMemo(() => display, [display]);
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrencyDisplay() {
  return useContext(CurrencyContext);
}

export function formatDisplayCurrency(amountInr: number, currency: string, rate: number) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(amountInr * rate);
}
