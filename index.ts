import { registerRootComponent } from 'expo';

// Фоновая задача объявляется до запуска интерфейса.
import './src/platform/background';
import App from './App';

registerRootComponent(App);
