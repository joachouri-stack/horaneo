"use client";

import { createContext, useContext } from "react";

/**
 * Page du site montrée dans l'aperçu : un bloc qui s'ouvre (Photos, Infos pratiques…) y affiche
 * sa page. Sans aperçu (pas de site à montrer), l'appel ne fait rien.
 */
export const PreviewPathContext = createContext<(path: string) => void>(() => {});

export const useShowInPreview = () => useContext(PreviewPathContext);
