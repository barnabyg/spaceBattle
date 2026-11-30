import { expect, it } from 'vitest';
import { isSoftwareRenderer } from './bloomPipeline';

it('tells a renderer that draws with the processor from a graphics card', () => {
  for (const name of [
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'llvmpipe, or similar',
    'softpipe',
    'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0), or similar',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'Apple Software Renderer',
  ])
    expect(isSoftwareRenderer(name), name).toBe(true);
  for (const name of [
    'ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar',
    'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Apple M2',
    'Mesa Intel(R) Xe Graphics (TGL GT2)',
    'Radeon RX 6800 XT, or similar',
  ])
    expect(isSoftwareRenderer(name), name).toBe(false);
});
