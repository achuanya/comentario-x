import { DOCUMENT, inject, Service } from '@angular/core';
import { ConfigService } from './config.service';

/**
 * Service that makes this instance visually distinguishable from others, based on its configured colour preset: it
 * tints the app's chrome and puts a coloured strip along the bottom of the favicon.
 */
@Service()
export class InstanceMarkService {

    private readonly doc       = inject<Document>(DOCUMENT);
    private readonly configSvc = inject(ConfigService);

    /**
     * Initialise the service.
     */
    async init(): Promise<void> {
        // Because this is invoked as a part of the app init process, we need to wait for the config to arrive
        await this.configSvc.init();

        const preset = this.configSvc.staticConfig.instanceColour;
        if (preset) {
            // Applying the attribute activates the preset's CSS variables (see styles.scss), the strip colour being one
            const root = this.doc.documentElement;
            root.setAttribute('data-instance-colour', preset);
            this.markFavicons(getComputedStyle(root).getPropertyValue('--app-instance-color').trim());
        }
    }

    /**
     * Put a strip of the given colour on every favicon of the page.
     */
    private markFavicons(colour: string): void {
        this.doc.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach(link => {
            const img = new Image();
            img.onload = () => link.href = this.drawStrip(img, colour);
            img.src = link.href;
        });
    }

    /**
     * Return a data URL of the given image with a strip of the given colour along its bottom edge.
     */
    private drawStrip(img: HTMLImageElement, colour: string): string {
        const size = img.naturalWidth;
        const canvas = this.doc.createElement('canvas');
        canvas.width = canvas.height = size;

        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, size, size);

        const height = Math.ceil(size / 4);
        ctx.fillStyle = colour;
        ctx.fillRect(0, size - height, size, height);
        return canvas.toDataURL('image/png');
    }
}
