const CopyWebpackPlugin = require('copy-webpack-plugin');
const browserLibs = require('node-libs-browser');
const path = require('path');
const webpack = require('webpack');

module.exports = {
    mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    devtool: 'cheap-module-source-map',
    target: 'web',
    resolve: {
        fallback: {
            zlib: browserLibs.zlib,
            stream: browserLibs.stream,
            assert: browserLibs.assert,
            util: browserLibs.util
        }
    },
    devServer: {
        static: false,
        host: '0.0.0.0',
        port: process.env.PORT || 8073
    },
    entry: {
        'benchmark': './src/playground/benchmark.js',
        'suite': './src/playground/suite.js',
        'video-sensing': './src/playground/video-sensing.js'
    },
    output: {
        path: path.resolve(__dirname, 'playground'),
        filename: '[name].js'
    },
    module: {
        rules: [
            {
                resourceQuery: /raw/,
                type: 'asset/source'
            },
            {
                test: /\.mp3$/,
                type: 'asset/resource',
                generator: {
                    filename: 'media/music/[hash][ext]'
                }
            },
            {
                test: /\.woff2$/,
                type: 'asset/inline'
            }
        ]
    },
    performance: {
        hints: false
    },
    plugins: [
        new webpack.ProvidePlugin({
            Buffer: [browserLibs.buffer, 'Buffer'],
            process: browserLibs.process
        }),
        new CopyWebpackPlugin({
            patterns: [
                {
                    context: 'src/playground',
                    from: '*.+(html|css)'
                }
            ]
        })
    ]
};
