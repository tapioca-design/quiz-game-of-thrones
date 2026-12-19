import { bootstrapApplication } from '@angular/platform-browser';
import { APP_TITLE, App } from './app';

// Use the same title in the browser tab and the application header.
document.title = APP_TITLE;
bootstrapApplication(App).catch((error: unknown) => console.error(error));
