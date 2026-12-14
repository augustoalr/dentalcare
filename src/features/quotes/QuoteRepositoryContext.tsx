import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  createDefaultQuoteRepository,
  type IQuoteRepository,
} from '@/services/repositories/quoteRepository';

const QuoteRepositoryContext = createContext<
  IQuoteRepository | null | undefined
>(undefined);

export interface QuoteRepositoryProviderProps {
  readonly children: ReactNode;
  readonly repository?: IQuoteRepository | null;
}

export function QuoteRepositoryProvider({
  children,
  repository,
}: QuoteRepositoryProviderProps) {
  const resolved = useMemo(
    () =>
      repository !== undefined ? repository : createDefaultQuoteRepository(),
    [repository],
  );

  return (
    <QuoteRepositoryContext.Provider value={resolved}>
      {children}
    </QuoteRepositoryContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useQuoteRepository(
  overrideRepository?: IQuoteRepository | null,
): IQuoteRepository | null {
  const contextRepo = useContext(QuoteRepositoryContext);

  return useMemo(() => {
    if (overrideRepository !== undefined) {
      return overrideRepository;
    }
    if (contextRepo !== undefined) {
      return contextRepo;
    }
    return createDefaultQuoteRepository();
  }, [contextRepo, overrideRepository]);
}
