import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getErrorMonitoringService } from '@/services/monitoring/errorMonitoringService';
import App from './App';
import './index.css';

getErrorMonitoringService().init();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
