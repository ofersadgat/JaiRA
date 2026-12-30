import { useState, type JSX } from "react";
import { View } from "@tamagui/core";
import type { ChatPlanView, ChatSettings } from "@jaira/shared/browser";
import { Composer, PhoneContext } from "@jaira/universal";
import type { Specimen } from "./registry";

/**
 * The model picker, as the composer's Model chip opens it, over a catalog as it was on 2026-12-30 (cut
 * down on the relay). It is a float, so the specimen is the composer it opens from: press the Model chip.
 *
 *  - `model-picker` — a composer with the room for its three columns;
 *  - `model-picker-side` — one as wide as a side panel, which has one column and a path;
 *  - `model-picker-phone` — a phone's.
 *
 *  - `composer-several` and its three others — a message asked of two models and of three, with less room,
 *    and on a phone (decision 0036).
 *
 * A pick, a pin and a thinking level all take, held by the page.
 */

/** One model a line: its id, what it takes and gives (a letter each), when it came out, its price in and out, what an alias runs; then what the library calls it: its name, family, version, serving, and the name of what an alias runs. */
const CATALOG = `
anthropic/claude-fable-5-2 tif t 1794253781 8,40 - | Fable 5.2 | Fable | 5.2 | - | -
anthropic/claude-haiku-5-5 tif t 1791397883 0.1,0.5 - | Haiku 5.5 | Haiku | 5.5 | - | -
anthropic/claude-mythos-5 tif t 1793287254 10,50 - | Mythos 5 | Mythos | 5 | - | -
anthropic/claude-mythos-5-1 tif t 1793287252 10,50 - | Mythos 5.1 | Mythos | 5.1 | - | -
anthropic/claude-mythos-5-2 tif t 1794189415 8,40 - | Mythos 5.2 | Mythos | 5.2 | - | -
anthropic/claude-opus-5-6 tif t 1797877359 4,20 - | Opus 5.6 | Opus | 5.6 | - | -
anthropic/claude-sonnet-5-5 tif t 1790618686 2,10 - | Sonnet 5.5 | Sonnet | 5.5 | - | -
anthropic/claude-sonnet-5-6 tif t 1797877358 2,10 - | Sonnet 5.6 | Sonnet | 5.6 | - | -
claude-cli/claude-fable-5 t t - - - | Fable 5 | Fable | 5 | - | -
claude-cli/claude-fable-5-1 t t - - - | Fable 5.1 | Fable | 5.1 | - | -
claude-cli/claude-fable-5-1[1m] t t - - - | Fable 5.1 | Fable | 5.1 | 1m | -
claude-cli/claude-fable-5-2 t t - - - | Fable 5.2 | Fable | 5.2 | - | -
claude-cli/claude-haiku-4-5-20251001 t t - - - | Haiku 4.5 | Haiku | 4.5 | - | -
claude-cli/claude-haiku-5-5 t t - - - | Haiku 5.5 | Haiku | 5.5 | - | -
claude-cli/claude-opus-4-6 t t - - - | Opus 4.6 | Opus | 4.6 | - | -
claude-cli/claude-opus-4-7 t t - - - | Opus 4.7 | Opus | 4.7 | - | -
claude-cli/claude-opus-4-8 t t - - - | Opus 4.8 | Opus | 4.8 | - | -
claude-cli/claude-opus-5 t t - - - | Opus 5 | Opus | 5 | - | -
claude-cli/claude-opus-5-5 t t - - - | Opus 5.5 | Opus | 5.5 | - | -
claude-cli/claude-sonnet-4-6 t t - - - | Sonnet 4.6 | Sonnet | 4.6 | - | -
claude-cli/claude-sonnet-5 t t - - - | Sonnet 5 | Sonnet | 5 | - | -
claude-cli/claude-sonnet-5-5 t t - - - | Sonnet 5.5 | Sonnet | 5.5 | - | -
claude-cli/default t t - - claude-opus-5-5 | Opus latest | Opus | latest | - | Opus 5.5
claude-cli/fable t t - - claude-fable-5-2 | Fable latest | Fable | latest | - | Fable 5.2
claude-cli/haiku t t - - claude-haiku-5-5 | Haiku latest | Haiku | latest | - | Haiku 5.5
claude-cli/opus t t - - claude-opus-5-5 | Opus latest | Opus | latest | - | Opus 5.5
claude-cli/sonnet t t - - claude-sonnet-5-5 | Sonnet latest | Sonnet | latest | - | Sonnet 5.5
claude-code/claude-fable-5 t t - - - | Fable 5 | Fable | 5 | - | -
claude-code/claude-fable-5-1 t t - - - | Fable 5.1 | Fable | 5.1 | - | -
claude-code/claude-fable-5-1[1m] t t - - - | Fable 5.1 | Fable | 5.1 | 1m | -
claude-code/claude-haiku-4-5-20251001 t t - - - | Haiku 4.5 | Haiku | 4.5 | - | -
claude-code/claude-opus-4-6 t t - - - | Opus 4.6 | Opus | 4.6 | - | -
claude-code/claude-opus-4-7 t t - - - | Opus 4.7 | Opus | 4.7 | - | -
claude-code/claude-opus-4-8 t t - - - | Opus 4.8 | Opus | 4.8 | - | -
claude-code/claude-opus-5 t t - - - | Opus 5 | Opus | 5 | - | -
claude-code/claude-opus-5-5 t t - - - | Opus 5.5 | Opus | 5.5 | - | -
claude-code/claude-opus-5-5[1m] t t - - - | Opus 5.5 | Opus | 5.5 | 1m | -
claude-code/claude-sonnet-4-6 t t - - - | Sonnet 4.6 | Sonnet | 4.6 | - | -
claude-code/claude-sonnet-5 t t - - - | Sonnet 5 | Sonnet | 5 | - | -
claude-code/default t t - - claude-opus-5-5 | Opus latest | Opus | latest | - | Opus 5.5
claude-code/haiku t t - - claude-haiku-4-5 | Haiku latest | Haiku | latest | - | Haiku 4.5
claude-code/opus t t - - claude-opus-5-5 | Opus latest | Opus | latest | - | Opus 5.5
claude-code/opus[1m] t t - - claude-opus-5-5 | Opus latest | Opus | latest | 1m | Opus 5.5
claude-code/sonnet t t - - claude-sonnet-5 | Sonnet latest | Sonnet | latest | - | Sonnet 5
codex-cli/default tia t - - gpt-6-3-astra | Astra latest | Astra | latest | - | GPT-6.3 Astra
codex-cli/gpt-5.5 ti t - - - | GPT-5.5 | GPT | 5.5 | - | -
codex-cli/gpt-5.6-luna ti t - - - | GPT-5.6 Luna | Luna | 5.6 | - | -
codex-cli/gpt-5.6-sol ti t - - - | GPT-5.6 Sol | Sol | 5.6 | - | -
codex-cli/gpt-5.6-terra ti t - - - | GPT-5.6 Terra | Terra | 5.6 | - | -
codex-cli/gpt-6-astra ti t - - - | GPT-6 Astra | Astra | 6 | - | -
codex-cli/gpt-6-luna ti t - - - | GPT-6 Luna | Luna | 6 | - | -
codex-cli/gpt-6-sol ti t - - - | GPT-6 Sol | Sol | 6 | - | -
codex-cli/gpt-6.1-sol ti t - - - | GPT-6.1 Sol | Sol | 6.1 | - | -
codex-cli/gpt-6.1-terra ti t - - - | GPT-6.1 Terra | Terra | 6.1 | - | -
codex-cli/gpt-6.2-astra ti t - - - | GPT-6.2 Astra | Astra | 6.2 | - | -
codex-cli/gpt-6.2-sol ti t - - - | GPT-6.2 Sol | Sol | 6.2 | - | -
codex-cli/gpt-6.3-astra tia t - - - | GPT-6.3 Astra | Astra | 6.3 | - | -
openai/gpt-4.1-nano itf t 1744651369 0.1,0.4 - | GPT-4.1 Nano | Nano | 4.1 | - | -
openai/gpt-5-mini tif t 1754587407 0.25,2 - | GPT-5 Mini | Mini | 5 | - | -
openai/gpt-5-nano tif t 1754587402 0.05,0.4 - | GPT-5 Nano | Nano | 5 | - | -
openai/gpt-5.6-cyber ti t 1793287256 12.5,75 - | GPT-5.6 Cyber | Cyber | 5.6 | - | -
openai/gpt-5.6-sol fit t 1783590850 5.5,33 - | GPT-5.6 Sol | Sol | 5.6 | - | -
openai/gpt-5.6-sol-pro fit t 1783590854 5,30 - | GPT-5.6 Sol Pro | Sol | 5.6 Pro | - | -
openai/gpt-6.1-sol fit t 1790702882 2,10 - | GPT-6.1 Sol | Sol | 6.1 | - | -
openai/gpt-6.1-sol-pro fit t 1790702886 2,10 - | GPT-6.1 Sol Pro | Sol | 6.1 Pro | - | -
openai/gpt-6.1-terra fit t 1793038409 1,5 - | GPT-6.1 Terra | Terra | 6.1 | - | -
openai/gpt-6.1-terra-pro fit t 1793038556 1,5 - | GPT-6.1 Terra Pro | Terra | 6.1 Pro | - | -
openai/gpt-6.2-astra fit t 1794938423 8,40 - | GPT-6.2 Astra | Astra | 6.2 | - | -
openai/gpt-6.2-astra-pro fit t 1794938432 8,40 - | GPT-6.2 Astra Pro | Astra | 6.2 Pro | - | -
openai/gpt-6.2-cyber t t 1797888342 40,200 - | GPT-6.2 Cyber | Cyber | 6.2 | - | -
openai/gpt-6.2-sol fit t 1794938371 2,10 - | GPT-6.2 Sol | Sol | 6.2 | - | -
openai/gpt-6.2-sol-pro fit t 1794938409 2,10 - | GPT-6.2 Sol Pro | Sol | 6.2 Pro | - | -
openai/gpt-6.3-astra fita t 1796996550 8,40 - | GPT-6.3 Astra | Astra | 6.3 | - | -
openai/gpt-oss-120b t t 1754414231 0.09,0.36 - | gpt-oss-120b | oss | 120b | - | -
openai/gpt-oss-20b t t 1754414229 0.17,0.36 - | gpt-oss-20b | oss | 20b | - | -
openai/gpt-oss-safeguard-20b t t 1761752836 0.17,0.36 - | gpt-oss-safeguard-20b | oss | safeguard 20b | - | -
openrouter/anthropic/claude-fable-5.2 tif t 1794253781 8,40 - | Fable 5.2 | Fable | 5.2 | - | -
openrouter/anthropic/claude-fable-5.2:batch tif t 1794253781 4,20 - | Fable 5.2 | Fable | 5.2 | batch | -
openrouter/anthropic/claude-haiku-5.5 tif t 1791397883 0.1,0.5 - | Haiku 5.5 | Haiku | 5.5 | - | -
openrouter/anthropic/claude-haiku-5.5:batch tif t 1791397883 0.05,0.25 - | Haiku 5.5 | Haiku | 5.5 | batch | -
openrouter/anthropic/claude-mythos-5 tif t 1793287254 10,50 - | Mythos 5 | Mythos | 5 | - | -
openrouter/anthropic/claude-mythos-5.1 tif t 1793287252 10,50 - | Mythos 5.1 | Mythos | 5.1 | - | -
openrouter/anthropic/claude-mythos-5.2 tif t 1794189415 8,40 - | Mythos 5.2 | Mythos | 5.2 | - | -
openrouter/anthropic/claude-opus-4.6 tif t 1770219050 5,25 - | Opus 4.6 | Opus | 4.6 | - | -
openrouter/anthropic/claude-opus-4.6:batch tif t 1770219050 2.5,12.5 - | Opus 4.6 | Opus | 4.6 | batch | -
openrouter/anthropic/claude-opus-4.7 tif t 1776351100 5,25 - | Opus 4.7 | Opus | 4.7 | - | -
openrouter/anthropic/claude-opus-4.7:batch tif t 1776351100 2.5,12.5 - | Opus 4.7 | Opus | 4.7 | batch | -
openrouter/anthropic/claude-opus-4.8 tif t 1779905091 5,25 - | Opus 4.8 | Opus | 4.8 | - | -
openrouter/anthropic/claude-opus-4.8:batch tif t 1779905091 2.5,12.5 - | Opus 4.8 | Opus | 4.8 | batch | -
openrouter/anthropic/claude-opus-5 tif t 1784912544 5,25 - | Opus 5 | Opus | 5 | - | -
openrouter/anthropic/claude-opus-5.5 tif t 1790094732 4,20 - | Opus 5.5 | Opus | 5.5 | - | -
openrouter/anthropic/claude-opus-5.6 tif t 1797877359 4,20 - | Opus 5.6 | Opus | 5.6 | - | -
openrouter/anthropic/claude-opus-5.6:batch tif t 1797877359 2,10 - | Opus 5.6 | Opus | 5.6 | batch | -
openrouter/anthropic/claude-opus-5:batch tif t 1784912544 2.5,12.5 - | Opus 5 | Opus | 5 | batch | -
openrouter/anthropic/claude-sonnet-4.6 tif t 1771342990 3,15 - | Sonnet 4.6 | Sonnet | 4.6 | - | -
openrouter/anthropic/claude-sonnet-4.6:batch tif t 1771342990 1.5,7.5 - | Sonnet 4.6 | Sonnet | 4.6 | batch | -
openrouter/anthropic/claude-sonnet-5 tif t 1782843083 2,10 - | Sonnet 5 | Sonnet | 5 | - | -
openrouter/anthropic/claude-sonnet-5.5 tif t 1790618686 2,10 - | Sonnet 5.5 | Sonnet | 5.5 | - | -
openrouter/anthropic/claude-sonnet-5.5:batch tif t 1790618686 1,5 - | Sonnet 5.5 | Sonnet | 5.5 | batch | -
openrouter/anthropic/claude-sonnet-5.6 tif t 1797877358 2,10 - | Sonnet 5.6 | Sonnet | 5.6 | - | -
openrouter/anthropic/claude-sonnet-5.6:batch tif t 1797877358 1,5 - | Sonnet 5.6 | Sonnet | 5.6 | batch | -
openrouter/anthropic/claude-sonnet-5:batch tif t 1782843083 1,5 - | Sonnet 5 | Sonnet | 5 | batch | -
openrouter/deepseek/deepseek-chat t t 1735241320 0.2574,1.0287 - | DeepSeek V3 | DeepSeek | V3 | - | -
openrouter/deepseek/deepseek-chat-v3.1 t t 1755779628 0.25,0.95 - | DeepSeek V3.1 | DeepSeek | V3.1 | - | -
openrouter/deepseek/deepseek-v3.2 t t 1764594642 0.26,0.38 - | DeepSeek V3.2 | DeepSeek | V3.2 | - | -
openrouter/deepseek/deepseek-v3.2-exp t t 1759150481 0.27,0.41 - | DeepSeek V3.2 Exp | DeepSeek | V3.2 Exp | - | -
openrouter/deepseek/deepseek-v4-flash t t 1777000666 0.09,0.18 - | DeepSeek V4 Flash 0423 | DeepSeek | V4 Flash 0423 | - | -
openrouter/deepseek/deepseek-v4-flash-0731 t t 1785478908 0.06,0.18 - | DeepSeek V4 Flash 0731 | DeepSeek | V4 Flash 0731 | - | -
openrouter/deepseek/deepseek-v4-pro t t 1777000679 0.89,1.5069 - | DeepSeek V4 Pro 0423 | DeepSeek | V4 Pro 0423 | - | -
openrouter/deepseek/deepseek-v4-pro-0813 t t 1786549364 1.32,3.96 - | DeepSeek V4 Pro 0813 | DeepSeek | V4 Pro 0813 | - | -
openrouter/deepseek/deepseek-v4.1-flash ti t 1789021285 0.05,0.24 - | DeepSeek V4.1 Flash | DeepSeek | V4.1 Flash | - | -
openrouter/deepseek/deepseek-v4.1-flash-1017 ti t 1792225624 0.04,0.3 - | DeepSeek V4.1 Flash 1017 | DeepSeek | V4.1 Flash 1017 | - | -
openrouter/deepseek/deepseek-v4.1-flash-1214 ti t 1797250980 0.015,0.06 - | DeepSeek V4.1 Flash 1214 | DeepSeek | V4.1 Flash 1214 | - | -
openrouter/google/gemini-2.5-pro tifav t 1750169544 1.25,10 - | gemini-2.5-pro | gemini | 2.5 pro | - | -
openrouter/google/gemini-3-flash-preview tifav t 1765987078 0.5,3 - | Gemini 3 Flash Preview | Gemini | 3 Flash Preview | - | -
openrouter/google/gemini-3.1-flash-lite tivfa t 1778168828 0.25,1.5 - | Gemini 3.1 Flash Lite | Gemini | 3.1 Flash Lite | - | -
openrouter/google/gemini-3.1-flash-lite-preview tivfa t 1772512673 0.25,1.5 - | gemini-3.1-flash-lite-preview | gemini | 3.1 flash lite preview | - | -
openrouter/google/gemini-3.8-flash tivfa t 1788362056 0.825,4.125 - | Gemini 3.8 Flash | Gemini | 3.8 Flash | - | -
openrouter/google/gemini-4-argon afitv t 1791907477 4,20 - | Gemini 4 Argon | Gemini | 4 Argon | - | -
openrouter/google/gemini-4-carbon afitv t 1794326871 4,20 - | Gemini 4 Carbon | Gemini | 4 Carbon | - | -
openrouter/google/gemini-4-hydrogen afitv t 1794506460 1.5,7.5 - | Gemini 4 Hydrogen | Gemini | 4 Hydrogen | - | -
openrouter/google/gemini-4-neon afitv t 1795006977 3,15 - | Gemini 4 Neon | Gemini | 4 Neon | - | -
openrouter/google/gemini-helium afitv t 1797612338 1.5,7.5 - | Gemini Helium | Gemini | Helium | - | -
openrouter/google/gemini-nano-banana-2.1 it it 1791300825 1.5,7.5 - | Nano Banana 2.1 | Nano | Banana 2.1 | - | -
openrouter/google/gemini-nano-banana-3 it it 1796749366 1.5,7.5 - | Nano Banana 3 | Nano | Banana 3 | - | -
openrouter/google/gemini-omni-1.1-flash tiv tv 1793825668 1.5,9 - | Gemini Omni 1.1 Flash | Gemini | Omni 1.1 Flash | - | -
openrouter/google/gemini-omni-1.2-flash tiv tv 1793898961 1.5,9 - | Gemini Omni 1.2 Flash | Gemini | Omni 1.2 Flash | - | -
openrouter/google/gemma-3-27b-it ti t 1741756359 0.08,0.45 - | Gemma 3 27B | Gemma | 3 27B | - | -
openrouter/google/gemma-3-4b-it ti t 1741905510 0.05,0.1 - | Gemma 3 4B | Gemma | 3 4B | - | -
openrouter/google/gemma-4-26b-a4b-it itv t 1775227989 0.06375,0.19125 - | Gemma 4 26B A4B | Gemma | 4 26B A4B | - | -
openrouter/google/gemma-4-31b-it itv t 1775148486 0.059,0.098 - | Gemma 4 31B | Gemma | 4 31B | - | -
openrouter/meta/muse-ember tivfa t 1794247648 0.1,0.5 - | Muse Ember | Muse | Ember | - | -
openrouter/meta/muse-ember-1.1 tivfa t 1796741635 0.07,0.35 - | Muse Ember 1.1 | Muse | Ember 1.1 | - | -
openrouter/meta/muse-glimmer-1.5 tiv t 1797630757 0.3,1.2 - | Muse Glimmer 1.5 | Muse | Glimmer 1.5 | - | -
openrouter/meta/muse-glimmer-30b ti t 1786302394 0.3,1.2 - | Muse Glimmer 30B | Muse | Glimmer 30B | - | -
openrouter/meta/muse-spark-1.1 tivf t 1784215741 1.25,4.25 - | Muse Spark 1.1 | Muse | Spark 1.1 | - | -
openrouter/meta/muse-spark-1.2 tivf t 1785959287 1.25,4.25 - | Muse Spark 1.2 | Muse | Spark 1.2 | - | -
openrouter/meta/muse-spark-1.3 tivf t 1788378359 1.25,4.25 - | Muse Spark 1.3 | Muse | Spark 1.3 | - | -
openrouter/meta/muse-spark-open tivfa t 1792087069 1.25,4.25 - | Muse Spark Open | Muse | Spark Open | - | -
openrouter/meta/muse-wonder tivfa t 1791807945 4,20 - | Muse Wonder | Muse | Wonder | - | -
openrouter/minimax/minimax-m1 t t 1750200414 0.55,2.2 - | minimax-m1 | minimax | m1 | - | -
openrouter/minimax/minimax-m2 t t 1761252093 0.255,1.02 - | minimax-m2 | minimax | m2 | - | -
openrouter/minimax/minimax-m2.1 t t 1766454997 0.3,1.2 - | minimax-m2.1 | minimax | m2.1 | - | -
openrouter/minimax/minimax-m2.5 t t 1770908502 0.3,1.2 - | MiniMax M2.5 | MiniMax | M2.5 | - | -
openrouter/minimax/minimax-m2.7 t t 1773836697 0.6,1.8 - | MiniMax M2.7 | MiniMax | M2.7 | - | -
openrouter/minimax/minimax-m3.1-flash tiv t 1792379569 0.15,0.6 - | MiniMax M3.1 Flash | MiniMax | M3.1 Flash | - | -
openrouter/minimax/minimax-m4 tiv t 1796311489 0.8,3.1 - | MiniMax M4 | MiniMax | M4 | - | -
openrouter/mistralai/mistral-5-flash ti t 1797522689 0.084,0.24 - | Mistral 5 Flash | Mistral | 5 Flash | - | -
openrouter/mistralai/mistral-5-nano ti t 1797522689 0.042,0.12 - | Mistral 5 Nano | Mistral | 5 Nano | - | -
openrouter/mistralai/mistral-large-2512 tif t 1764624472 0.5,1.5 - | Mistral Large 3 2512 | Mistral | Large 3 2512 | - | -
openrouter/mistralai/mistral-large-4-0 ti t 1791294122 0.7,2.1 - | Mistral Large 4 | Mistral | Large 4 | - | -
openrouter/mistralai/mistral-medium-3 tif t 1746627341 0.44,2.2 - | mistral-medium-3 | mistral | medium 3 | - | -
openrouter/mistralai/mistral-medium-3.1 tif t 1755095639 0.44,2.2 - | mistral-medium-3.1 | mistral | medium 3.1 | - | -
openrouter/mistralai/mistral-nemo t t 1721347200 0.029,0.03 - | Mistral Nemo | Mistral | Nemo | - | -
openrouter/mistralai/mistral-small-3.1-24b-instruct ti t 1742238937 0.351,0.555 - | Mistral Small 3.1 24B | Mistral | Small 3.1 24B | - | -
openrouter/mistralai/mistral-small-3.2-24b-instruct it t 1750443016 0.075,0.2 - | Mistral Small 3.2 24B | Mistral | Small 3.2 24B | - | -
openrouter/mistralai/pixtral-large-2502 ti t 1795135865 2,6 - | Pixtral Large 2502 | Pixtral | Large 2502 | - | -
openrouter/moonshotai/kimi-k2-thinking t t 1762440622 0.6,2.5 - | kimi-k2-thinking | kimi | k2 thinking | - | -
openrouter/moonshotai/kimi-k2.5 ti t 1769487076 0.6,3 - | Kimi K2.5 | Kimi | K2.5 | - | -
openrouter/moonshotai/kimi-k2.6 ti t 1776699402 0.65,3.41 - | Kimi K2.6 | Kimi | K2.6 | - | -
openrouter/moonshotai/kimi-k2.7-code ti t 1781266361 0.63,3.5 - | Kimi K2.7 Code | Kimi | K2.7 Code | - | -
openrouter/moonshotai/kimi-k3 tiv t 1784215858 0.192,15.9 - | Kimi K3 | Kimi | K3 | - | -
openrouter/moonshotai/kimi-k3.1-pro tiv t 1792778188 0.3,8 - | Kimi K3.1 Pro | Kimi | K3.1 Pro | - | -
openrouter/moonshotai/kimi-k3.2-flash tiv t 1798207066 0.3,1.2 - | Kimi K3.2 Flash | Kimi | K3.2 Flash | - | -
openrouter/openai/gpt-4 t t 1685232000 30,60 - | gpt-4 | gpt | 4 | - | -
openrouter/openai/gpt-4.1-nano itf t 1744651369 0.1,0.4 - | GPT-4.1 Nano | Nano | 4.1 | - | -
openrouter/openai/gpt-5-mini tif t 1754587407 0.25,2 - | GPT-5 Mini | Mini | 5 | - | -
openrouter/openai/gpt-5-nano tif t 1754587402 0.05,0.4 - | GPT-5 Nano | Nano | 5 | - | -
openrouter/openai/gpt-5.1 itf t 1763060305 1.25,10 - | GPT-5.1 | GPT | 5.1 | - | -
openrouter/openai/gpt-5.1-codex-mini it t 1763057820 0.25,2 - | GPT-5.1-Codex-Mini | Codex | 5.1 Mini | - | -
openrouter/openai/gpt-5.6-cyber ti t 1793287256 12.5,75 - | GPT-5.6 Cyber | Cyber | 5.6 | - | -
openrouter/openai/gpt-5.6-sol fit t 1783590850 5.5,33 - | GPT-5.6 Sol | Sol | 5.6 | - | -
openrouter/openai/gpt-5.6-sol-pro fit t 1783590854 5,30 - | GPT-5.6 Sol Pro | Sol | 5.6 Pro | - | -
openrouter/openai/gpt-6.1-sol fit t 1790702882 2,10 - | GPT-6.1 Sol | Sol | 6.1 | - | -
openrouter/openai/gpt-6.1-sol-pro fit t 1790702886 2,10 - | GPT-6.1 Sol Pro | Sol | 6.1 Pro | - | -
openrouter/openai/gpt-6.1-terra fit t 1793038409 1,5 - | GPT-6.1 Terra | Terra | 6.1 | - | -
openrouter/openai/gpt-6.1-terra-pro fit t 1793038556 1,5 - | GPT-6.1 Terra Pro | Terra | 6.1 Pro | - | -
openrouter/openai/gpt-6.2-astra fit t 1794938423 8,40 - | GPT-6.2 Astra | Astra | 6.2 | - | -
openrouter/openai/gpt-6.2-astra-pro fit t 1794938432 8,40 - | GPT-6.2 Astra Pro | Astra | 6.2 Pro | - | -
openrouter/openai/gpt-6.2-astra-pro:batch fit t 1794938432 4,20 - | GPT-6.2 Astra Pro | Astra | 6.2 Pro | batch | -
openrouter/openai/gpt-6.2-astra:batch fit t 1794938423 4,20 - | GPT-6.2 Astra | Astra | 6.2 | batch | -
openrouter/openai/gpt-6.2-cyber t t 1797888342 40,200 - | GPT-6.2 Cyber | Cyber | 6.2 | - | -
openrouter/openai/gpt-6.2-sol fit t 1794938371 2,10 - | GPT-6.2 Sol | Sol | 6.2 | - | -
openrouter/openai/gpt-6.2-sol-pro fit t 1794938409 2,10 - | GPT-6.2 Sol Pro | Sol | 6.2 Pro | - | -
openrouter/openai/gpt-6.3-astra fita t 1796996550 8,40 - | GPT-6.3 Astra | Astra | 6.3 | - | -
openrouter/openai/gpt-6.3-astra:batch fita t 1796996550 4,20 - | GPT-6.3 Astra | Astra | 6.3 | batch | -
openrouter/openai/gpt-oss-120b t t 1754414231 0.09,0.36 - | gpt-oss-120b | oss | 120b | - | -
openrouter/openai/gpt-oss-20b t t 1754414229 0.17,0.36 - | gpt-oss-20b | oss | 20b | - | -
openrouter/openai/o1 tif t 1734459999 15,60 - | o1 | o series | o1 | - | -
openrouter/openai/o1-pro tif t 1742423211 150,600 - | o1-pro | o series | o1-pro | - | -
openrouter/openai/o3 itf t 1744823457 2,8 - | o3 | o series | o3 | - | -
openrouter/openai/o3-mini tf t 1738351721 1.1,4.4 - | o3-mini | o series | o3-mini | - | -
openrouter/openai/o3-pro tfi t 1749598352 20,80 - | o3-pro | o series | o3-pro | - | -
openrouter/openai/o4-mini itf t 1744820942 1.1,4.4 - | o4-mini | o series | o4-mini | - | -
openrouter/qwen/qwen3-14b t t 1745876478 0.12,0.24 - | Qwen3 14B | Qwen | 3 14B | - | -
openrouter/qwen/qwen3-30b-a3b t t 1745878604 0.12,0.5 - | Qwen3 30B A3B | Qwen | 3 30B A3B | - | -
openrouter/qwen/qwen3-coder-30b-a3b-instruct t t 1753972379 0.07,0.28 - | Qwen3 Coder 30B A3B Instruct | Qwen | 3 Coder 30B A3B Instruct | - | -
openrouter/qwen/qwen3-next-80b-a3b-instruct t t 1757612213 0.09,1.1 - | Qwen3 Next 80B A3B Instruct | Qwen | 3 Next 80B A3B Instruct | - | -
openrouter/qwen/qwen3-next-80b-a3b-thinking t t 1757612284 0.15,1.2 - | qwen3-next-80b-a3b-thinking | qwen | 3 next 80b a3b thinking | - | -
openrouter/qwen/qwen3.5-122b-a10b tiv t 1772053789 0.26,2.08 - | Qwen3.5-122B-A10B | Qwen | 3.5-122B A10B | - | -
openrouter/qwen/qwen3.5-27b tiv t 1772053810 0.26,2.6 - | Qwen3.5-27B | Qwen | 3.5-27B | - | -
openrouter/qwen/qwen3.5-35b-a3b tiv t 1772053822 0.14,1 - | Qwen3.5-35B-A3B | Qwen | 3.5-35B A3B | - | -
openrouter/qwen/qwen3.5-397b-a17b tiv t 1771223018 0.5,3.6 - | Qwen3.5 397B A17B | Qwen | 3.5 397B A17B | - | -
openrouter/qwen/qwen3.5-9b tiv t 1773152396 0.085,0.125 - | Qwen3.5-9B | Qwen | 3.5-9B | - | -
openrouter/qwen/qwen3.5-plus-20260420 tiv t 1777261368 0.3,1.8 - | Qwen3.5 Plus 2026-04-20 | Qwen | 3.5 Plus 2026-04-20 | - | -
openrouter/qwen/qwen3.6-27b tiv t 1777255064 0.45,3.2 - | Qwen3.6 27B | Qwen | 3.6 27B | - | -
openrouter/qwen/qwen3.6-35b-a3b tiv t 1777260255 0.12,0.9 - | Qwen3.6 35B A3B | Qwen | 3.6 35B A3B | - | -
openrouter/qwen/qwen3.6-flash tiv t 1777261362 0.1875,1.125 - | Qwen3.6 Flash | Qwen | 3.6 Flash | - | -
openrouter/qwen/qwen3.6-plus tiv t 1775133557 0.325,1.95 - | Qwen3.6 Plus | Qwen | 3.6 Plus | - | -
openrouter/qwen/qwen3.7-flash tiv t 1785190561 0.03,0.13 - | Qwen3.7 Flash | Qwen | 3.7 Flash | - | -
openrouter/qwen/qwen3.7-plus ti t 1780491783 0.32,1.28 - | Qwen3.7 Plus | Qwen | 3.7 Plus | - | -
openrouter/qwen/qwen3.8-2.4t-a95b t t 1786551702 2,6 - | Qwen3.8 2.4T A95B | Qwen | 3.8 2.4T A95B | - | -
openrouter/qwen/qwen3.8-27b tiv t 1786722910 0.06,1.96 - | Qwen3.8 27B | Qwen | 3.8 27B | - | -
openrouter/qwen/qwen3.8-flash tiv t 1787773060 0.15,0.47 - | Qwen3.8 Flash | Qwen | 3.8 Flash | - | -
openrouter/qwen/qwen3.8-flash-next tiv t 1797366751 0.15,0.5 - | qwen3.8-flash-next | qwen | 3.8 flash next | - | -
openrouter/qwen/qwen3.8-max-0902 tiv t 1788469704 2,6 - | Qwen3.8 Max (0902) | Qwen | 3.8 Max (0902) | - | -
openrouter/qwen/qwen4-35b-a3b tiv t 1796350868 0.06,0.36 - | Qwen4 35B A3B | Qwen | 4 35B A3B | - | -
openrouter/qwen/qwen4-max tiv t 1794795526 1.425,4.275 - | Qwen4 Max | Qwen | 4 Max | - | -
openrouter/scaledown/extract tif t 1791893351 0.04,0 - | Extract | Extract | Extract | - | -
openrouter/scaledown/summarize tif t 1791893360 0.04,0 - | Summarize | Summarize | Summarize | - | -
openrouter/scaledown/toolcall-fast t t 1797356898 0.04,0 - | Toolcall Fast | Toolcall | Fast | - | -
openrouter/tngtech/deepseek-r1t2-chimera t t 1751986985 1,2.625 - | DeepSeek R1T2 Chimera | DeepSeek | R1T2 Chimera | - | -
openrouter/x-ai/grok-4.6:batch tif t 1786548957 1.6,4.8 - | Grok 4.6 | Grok | 4.6 | batch | -
openrouter/x-ai/grok-4.7 tif t 1790007541 2,6 - | Grok 4.7 | Grok | 4.7 | - | -
openrouter/x-ai/grok-4.7:batch tif t 1790007541 1.6,4.8 - | Grok 4.7 | Grok | 4.7 | batch | -
openrouter/z-ai/glm-4.5-air t t 1753471258 0.2,1.1 - | GLM 4.5 Air | GLM | 4.5 Air | - | -
openrouter/z-ai/glm-4.5v ti t 1754922288 0.6,1.8 - | glm-4.5v | glm | 4.5v | - | -
openrouter/z-ai/glm-4.6 t t 1759235576 0.5,2 - | GLM 4.6 | GLM | 4.6 | - | -
openrouter/z-ai/glm-4.6v itv t 1765207462 0.3,0.9 - | GLM 4.6V | GLM | 4.6V | - | -
openrouter/z-ai/glm-4.7 t t 1766378014 0.4,1.75 - | GLM 4.7 | GLM | 4.7 | - | -
openrouter/z-ai/glm-4.7-flash t t 1768833913 0.0605,0.4 - | GLM 4.7 Flash | GLM | 4.7 Flash | - | -
openrouter/z-ai/glm-5 t t 1770829182 0.6,1.92 - | GLM 5 | GLM | 5 | - | -
openrouter/z-ai/glm-5.1 t t 1775578025 1.95,6.2 - | GLM 5.1 | GLM | 5.1 | - | -
openrouter/z-ai/glm-5.2 t t 1781631930 0.065,5.2 - | GLM 5.2 | GLM | 5.2 | - | -
openrouter/z-ai/glm-5.3 t t 1787086655 0.0774,1.554 - | GLM 5.3 | GLM | 5.3 | - | -
openrouter/z-ai/glm-5.3-flash tiv t 1787752741 0.075,0.25 - | GLM 5.3 Flash | GLM | 5.3 Flash | - | -
openrouter/z-ai/glm-5.3-flashx tiv t 1789744020 0.37,1.25 - | GLM 5.3 FlashX | GLM | 5.3 FlashX | - | -
openrouter/z-ai/glm-5.3-flashx-legal tiv t 1793626154 0.37,1.25 - | GLM 5.3 FlashX Legal | GLM | 5.3 FlashX Legal | - | -
openrouter/z-ai/glm-5.3-prime t t 1790199651 1.68,5.28 - | GLM 5.3 Prime | GLM | 5.3 Prime | - | -
openrouter/z-ai/glm-5.4 tiv t 1796186836 1.4,4.4 - | GLM 5.4 | GLM | 5.4 | - | -
openrouter/~anthropic/claude-fable-latest tif t 1781029944 8,40 - | Fable latest | Fable | latest | - | -
openrouter/~anthropic/claude-haiku-latest tif t 1777318492 0.1,0.5 - | Haiku latest | Haiku | latest | - | -
openrouter/~anthropic/claude-opus-latest tif t 1776795361 4,20 - | Opus latest | Opus | latest | - | -
openrouter/~anthropic/claude-sonnet-latest tif t 1777318368 2,10 - | Sonnet latest | Sonnet | latest | - | -
openrouter/~deepseek/deepseek-flash-latest ti t 1789399150 0.015,0.06 - | DeepSeek Flash Latest | DeepSeek | Flash Latest | - | -
openrouter/~deepseek/deepseek-pro-latest t t 1789399174 1.32,3.96 - | DeepSeek Pro Latest | DeepSeek | Pro Latest | - | -
openrouter/~deepseek/deepseek-v4-flash-latest t t 1785606009 0.06,0.18 - | DeepSeek V4 Flash Latest | DeepSeek | V4 Flash Latest | - | -
openrouter/~google/gemini-carbon-latest afitv t 1796076156 4,20 - | Gemini Carbon Latest | Gemini | Carbon Latest | - | -
openrouter/~google/gemini-flash-latest afitv t 1777318398 1.5,7.5 - | Gemini Flash Latest | Gemini | Flash Latest | - | -
openrouter/~google/gemini-helium-latest afitv t 1797612338 1.5,7.5 - | Gemini Helium Latest | Gemini | Helium Latest | - | -
openrouter/~google/gemini-hydrogen-latest afitv t 1796076157 1.5,7.5 - | gemini-hydrogen-latest | gemini | hydrogen latest | - | -
openrouter/~google/gemini-neon-latest afitv t 1796075579 3,15 - | Gemini Neon Latest | Gemini | Neon Latest | - | -
openrouter/~google/gemini-pro-latest afitv t 1777318451 4,20 - | Gemini Pro Latest | Gemini | Pro Latest | - | -
openrouter/~moonshotai/kimi-latest tiv t 1777318428 0.192,15.9 - | Kimi Latest | Kimi | latest | - | -
openrouter/~moonshotai/kimi-pro-latest tiv t 1796047803 0.3,8 - | Kimi Pro Latest | Kimi | Pro Latest | - | -
openrouter/~openai/gpt-astra-latest fita t 1789130932 8,40 - | GPT Astra Latest | Astra | latest | - | -
openrouter/~openai/gpt-sol-latest fit t 1789130928 2,10 - | GPT Sol Latest | Sol | latest | - | -
openrouter/~openai/gpt-terra-latest fit t 1789130925 1,5 - | GPT Terra Latest | Terra | latest | - | -
openrouter/~x-ai/grok-latest tif t 1783519360 2,6 - | Grok Latest | Grok | latest | - | -
openrouter/~z-ai/glm-flash-latest tiv t 1787817633 0.075,0.25 - | GLM Flash Latest | GLM | Flash Latest | - | -
openrouter/~z-ai/glm-latest tiv t 1787151053 1.4,4.4 - | GLM Latest | GLM | latest | - | -
`;

const KINDS: Record<string, string> = { t: "text", i: "image", f: "file", a: "audio", v: "video" };
const kinds = (letters: string): string[] => [...letters].map((l) => KINDS[l] ?? l);

const MODELS: ChatPlanView["available"]["models"] = CATALOG.trim()
  .split("\n")
  .map((line) => {
    const [facts = "", short = "", family = "", version = "", variant = "-", now = "-"] = line.split(" | ");
    const [id = "", input = "", output = "", released = "-", price = "-", runs = "-"] = facts.split(" ");
    const [cost = 0, out = 0] = price.split(",").map(Number);
    return {
      id,
      input: kinds(input),
      output: kinds(output),
      naming: { name: short, short, family, version, latest: /latest$/i.test(version), ...(variant !== "-" ? { variant } : {}), ...(now !== "-" ? { runs: { short: now, version: now.replace(`${family} `, "") } } : {}) },
      ...(id.startsWith("claude-cli/") || id.startsWith("codex-cli/") ? { levels: "low–max" } : {}),
      ...(released !== "-" ? { released: Number(released) } : {}),
      ...(price !== "-" ? { price: { input: cost, output: out } } : {}),
      ...(runs !== "-" ? { runs } : {}),
    };
  });

function Stage({ width, phone = false, also }: { width: number; phone?: boolean; also?: ChatSettings["also"] }): JSX.Element {
  const [overrides, setOverrides] = useState<ChatSettings>({ model: "claude-cli/claude-opus-5-5", reasoning: { effort: "high" }, ...(also !== undefined ? { also } : {}) });
  const plan = {
    settings: overrides,
    origin: { model: "override", reasoning: "override", tools: "unset", permissions: "unset" },
    unresolved: [],
    live: "idle",
    effective: { model: overrides.model ?? "claude-cli/default", reasoning: overrides.reasoning?.effort ?? "the model's default", permissions: "full access" },
    available: { routes: ["claude-cli", "claude-code", "codex-cli", "anthropic", "openai", "openrouter", "my-agent"], tools: [], models: MODELS },
  } as unknown as ChatPlanView;
  return (
    <PhoneContext.Provider value={phone}>
      <View width={width} height={640} justifyContent="flex-end">
        <Composer plan={plan} overrides={overrides} onOverrides={setOverrides} onSend={() => undefined} value="" onValue={() => undefined} placeholder={also !== undefined ? `Reply to all ${also.length + 1}` : "Ask for more changes…"} several={also !== undefined} />
      </View>
    </PhoneContext.Provider>
  );
}

const ONE_MORE: ChatSettings["also"] = [{ id: "a", model: "codex-cli/gpt-6.3-astra", reasoning: { effort: "high" } }];
const TWO_MORE: ChatSettings["also"] = [...ONE_MORE, { id: "b", model: "anthropic/claude-opus-5-6" }];

export const MODEL_PICKER_SPECIMENS: Record<string, Specimen> = {
  "model-picker": { width: 900, rn: () => <Stage width={900} /> },
  "model-picker-side": { width: 400, rn: () => <Stage width={400} /> },
  "model-picker-phone": { width: 390, rn: () => <Stage width={390} phone /> },
  "composer-several": { width: 900, rn: () => <Stage width={900} also={ONE_MORE} /> },
  "composer-several-three": { width: 900, rn: () => <Stage width={900} also={TWO_MORE} /> },
  "composer-several-side": { width: 400, rn: () => <Stage width={400} also={TWO_MORE} /> },
  "composer-several-phone": { width: 390, rn: () => <Stage width={390} phone also={ONE_MORE} /> },
};
