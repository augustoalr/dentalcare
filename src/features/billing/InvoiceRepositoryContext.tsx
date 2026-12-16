import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  createDefaultInvoiceRepository,
  type IInvoiceRepository,
} from '@/services/repositories/invoiceRepository';

const InvoiceRepositoryContext = createContext<
  IInvoiceRepository | null | undefined
>(undefined);

export interface InvoiceRepositoryProviderProps {
  readonly children: ReactNode;
  readonly repository?: IInvoiceRepository | null;
}

export function InvoiceRepositoryProvider({
  children,
  repository,
}: InvoiceRepositoryProviderProps) {
  const resolved = useMemo(
    () =>
      repository !== undefined ? repository : createDefaultInvoiceRepository(),
    [repository],
  );

  return (
    <InvoiceRepositoryContext.Provider value={resolved}>
      {children}
    </InvoiceRepositoryContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useInvoiceRepository(
  overrideRepository?: IInvoiceRepository | null,
): IInvoiceRepository | null {
  const contextRepo = useContext(InvoiceRepositoryContext);

  return useMemo(() => {
    if (overrideRepository !== undefined) {
      return overrideRepository;
    }
    if (contextRepo !== undefined) {
      return contextRepo;
    }
    return createDefaultInvoiceRepository();
  }, [contextRepo, overrideRepository]);
}
