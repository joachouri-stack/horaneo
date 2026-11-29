import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

/** Formulaire à remplir par la cliente : jamais référencé ; textes du formulaire envoyés au navigateur. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function FormLayout({ children }: LayoutProps<"/[locale]/formulaire">) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider
      messages={{
        formFill: messages.formFill,
        errors: messages.errors,
        signer: { pad: messages.signer.pad },
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}
