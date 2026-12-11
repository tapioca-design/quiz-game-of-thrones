import { bootstrapApplication } from '@angular/platform-browser';
import { APP_TITLE, App } from './app';

document.title = APP_TITLE;
bootstrapApplication(App).catch((error: unknown) => console.error(error));
