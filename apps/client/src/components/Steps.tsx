import { useTranslation } from "react-i18next";
import { Stepper } from "@zerobunker/ui";

/** The five storage steps (design V2-NewVault … V2-Sealed): space & key, providers, payment, upload, seal. */
export function StorageSteps({ current }: { current: 0 | 1 | 2 | 3 | 4 }) {
  const { t } = useTranslation();
  return (
    <Stepper
      label={t("steps.label")}
      current={current}
      steps={[t("steps.space"), t("steps.providers"), t("steps.payment"), t("steps.upload"), t("steps.seal")]}
    />
  );
}
