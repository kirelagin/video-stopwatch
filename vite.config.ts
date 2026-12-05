// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { defineConfig } from 'vite';
// Relative asset and worker URLs support both / and /<repository>/ on Pages.
export default defineConfig({ base: './' });
