import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

/** Lien de partage d'un document : jamais référencé ; textes du formulaire envoyés au navigateur. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ShareLayout({ children }: LayoutProps<"/[locale]/partage">) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={{ share: messages.share, errors: messages.errors }}>
      {children}
    </NextIntlClientProvider>
  );
}
