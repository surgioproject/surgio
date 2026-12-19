import EmojiRegex from 'emoji-regex'
import _ from 'lodash'

import { FLAGS } from '../misc/flag_cn.js'

import type { CommandConfigBeforeNormalize } from '../types.js'

interface FlagMatcher {
  emoji: string
  matches: (str: string, uppercase: string) => boolean
}

const createFlagMatcher = (
  name: string | RegExp,
  emoji: string,
): FlagMatcher => {
  if (!_.isRegExp(name) && /[\u4E00-\u9FA5]/.test(name)) {
    return { emoji, matches: (_str, uppercase) => uppercase.includes(name) }
  }

  const regex = _.isRegExp(name)
    ? name
    : new RegExp(`(^|\\b)${name}(\\b|$)`, 'i')
  return {
    emoji,
    matches: (str) => {
      regex.lastIndex = 0
      return regex.test(str)
    },
  }
}

export type FlagPrepender = (
  str: string,
  removeExistingEmoji?: boolean,
) => string

const baseFlagMap = new Map<string | RegExp, FlagMatcher>()
const customFlagMap = new Map<string | RegExp, FlagMatcher>()

for (const [key, value] of Object.entries(FLAGS)) {
  value.forEach((name: string) => {
    baseFlagMap.set(name, createFlagMatcher(name, key))
  })
}

export const addFlagMap = (name: string | RegExp, emoji: string): void => {
  customFlagMap.set(name, createFlagMatcher(name, emoji))
}

const populateFlagMatchers = (
  target: Map<string | RegExp, FlagMatcher>,
  flags: CommandConfigBeforeNormalize['flags'],
): void => {
  for (const [emoji, names] of Object.entries(flags ?? {})) {
    for (const name of Array.isArray(names) ? names : [names]) {
      target.set(name, createFlagMatcher(name, emoji))
    }
  }
}

export const registerFlags = (
  flags: CommandConfigBeforeNormalize['flags'],
): void => {
  populateFlagMatchers(customFlagMap, flags)
}

const prependFlagWith = (
  str: string,
  removeExistingEmoji: boolean,
  customMatchers: ReadonlyMap<string | RegExp, FlagMatcher>,
): string => {
  const emojiRegex = EmojiRegex()
  const existingEmoji = emojiRegex.exec(str)

  if (existingEmoji) {
    if (removeExistingEmoji) {
      // 去除已有的 emoji
      str = removeFlag(str)
    } else {
      // 不作处理
      return str
    }
  }

  const uppercase = str.toUpperCase()
  for (const { matches, emoji } of customMatchers.values()) {
    if (matches(str, uppercase)) {
      return `${emoji} ${str}`
    }
  }

  for (const [name, { matches, emoji }] of baseFlagMap.entries()) {
    if (customMatchers.has(name)) continue
    if (matches(str, uppercase)) {
      return `${emoji} ${str}`
    }
  }

  return str
}

export const createFlagPrepender = (
  flags: CommandConfigBeforeNormalize['flags'],
): FlagPrepender => {
  const customMatchers = new Map<string | RegExp, FlagMatcher>()
  populateFlagMatchers(customMatchers, flags)
  return (str, removeExistingEmoji = false) =>
    prependFlagWith(str, removeExistingEmoji, customMatchers)
}

export const prependFlag = (str: string, removeExistingEmoji = false): string =>
  prependFlagWith(str, removeExistingEmoji, customFlagMap)

export const removeFlag = (str: string): string => {
  const emojiRegex = EmojiRegex()
  return str.replace(emojiRegex, '').trim()
}
