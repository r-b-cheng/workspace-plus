import { createRoot } from 'react-dom/client';

import { MenuSearch } from './features/menu-search/menu-search';
import './styles/app.css';

createRoot(document.getElementById('root') as HTMLElement).render(<MenuSearch />);
