"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";

/** Shared body of the error and not-found pages. Pass `retry` for a crash. */
export function ErrorView({ retry }: { retry?: () => void }) {
  const t = useTranslations("ErrorPages");
  return (
    <div role="alert" className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-4 text-center">
      <h2 className="text-base font-semibold text-foreground">{t(retry ? "errorTitle" : "notFoundTitle")}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{t(retry ? "errorBody" : "notFoundBody")}</p>
      <div className="flex gap-2">
        {retry && <Button onClick={retry}>{t("retry")}</Button>}
        <Link href="/dashboard" className={buttonVariants({ variant: retry ? "outline" : "default" })}>
          {t("home")}
        </Link>
      </div>
    </div>
  );
}
