import type { Provider } from "../api/providerTypes";
import { useMyProvider } from "./useMyProvider";

/** The signed-in account's provider, inside the provider section (which guards for null). */
export function useProvider(): Provider {
  const q = useMyProvider();
  if (!q.data) throw new Error("useProvider outside the provider section");
  return q.data;
}
