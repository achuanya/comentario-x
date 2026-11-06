'use strict';

import { pipeline } from 'node:stream/promises';
import gulp from 'gulp';
import * as dartSass from 'sass-embedded';
import gulpSass from 'gulp-sass';
import gif from 'gulp-if';
import jest from 'gulp-jest';
import sourcemaps from 'gulp-sourcemaps';
import cleanCss from 'gulp-clean-css';
import webpack from 'webpack-stream';

const sass = gulpSass(dartSass);
const { dest, parallel, src, watch } = gulp;

/** Whether we're running in the production mode (default). */
const isProd = ((process.env.NODE_ENV || 'production').trim().toLowerCase() === 'production');

// Load and tweak Webpack config
import webpackCfgJs from './webpack.config.js';
const webpackConfig = {
    ...webpackCfgJs,
    mode: isProd ? 'production' : 'development',
    devtool: isProd ? undefined : 'eval-source-map',
}

const sources = {
    scss:       './scss/*.scss',
    typescript: './src/**/*.ts',
};

const buildDir = '../build/frontend/';

/** Whether we're watching the source tree, as opposed to a one-off build. */
let watching = false;

/**
 * Run the given streams as a pipeline. An error fails the task, except in the watch mode, where it's only logged to
 * keep watching. Uses pipeline() rather than pipe(), as the latter doesn't pass errors on to the task.
 */
const run = (...streams) => {
    const done = pipeline(...streams);
    return watching ? done.catch(err => console.error(err.messageFormatted ?? err.message)) : done;
};

/** Compile SCSS files into CSS. */
const compileCss = () => run(
    src(sources.scss),
    gif(!isProd, sourcemaps.init()),
    sass({outputStyle: isProd ? 'compressed' : 'expanded'}),
    // Write out source maps in non-prod mode
    gif(!isProd, sourcemaps.write()),
    // Cleanup CSS in prod mode
    gif(isProd, cleanCss()),
    dest(buildDir));

/** Compile Typescript files. */
const compileTypescript = () => run(
    src('./src/index.ts'),
    webpack(webpackConfig),
    dest(buildDir));

/** Run all build tasks in parallel. */
export const build = parallel(compileCss, compileTypescript);

/** Run unit tests. */
export const test = () =>
    src('./src')
        .pipe(jest.default({
            automock: false,
        }));

/** Run unit tests and watch. */
export const testWatch = () =>
    src('./src')
        .pipe(jest.default({
            automock: false,
            watch:    true,
        }));

/** Watch the source tree and rebuild the code on changes. */
export const start = () => {
    watching = true;
    build();
    watch(sources.scss,       compileCss);
    watch(sources.typescript, compileTypescript);
}

/** The default is to build. */
export default build;
