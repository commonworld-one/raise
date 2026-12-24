// Share images and a Muse's own uploaded picture: the picture is baked into the card's palette format (src/avatarog.ts)
// when it is stored, so the renderer never decodes an image at request time, and a Muse without one keeps the monogram.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { get, makeMuse } from './helpers';
import { decodePng } from '../src/png';
import { OG_AVATAR_COLORS, OG_AVATAR_SIZE, bakeAvatar, openBakedAvatar } from '../src/avatarog';

// A 32x32 red disc on white, in the three types an uploaded avatar can be.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAiElEQVR4nGP8//8/Ay0BE01NHxYWsBCj6KS8PC4p84cP8etlxB/JeIwm0hqcFhBpNEFrsMcBGabj0oXFAvJMx6WX7smUEudjNYG+PqDc+ZjmDP2iYtSCUQuobAHB2oNIgGwO3YOIck+gmTAQkUyJJzD1YvcBeXZg1TVwrQoiraG0XUQ5GPpFBQDBUDkr2w8NFgAAAABJRU5ErkJggg==';
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAgACADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3yWWOCF5ppFjijUs7ucBQOSST0Fed6t8X9LtLgRaZZS36D70rP5K9BjblST3ByB070fF/VprTRLPTIhhL6Rmlbj7se07cY7synII+7714xXHXryjLlifR5VlVKtS9tW1vsj2LTvjHYz3ax6hpctpA2B50cvm7TkckbQcYyeMnjoa9Esb611OxhvbKZZreZdySL0I/oexB5B4r5Zr1L4OatMLu/wBGYZgaP7Uh4+VgVVu2TkFe/G33pUcRJy5ZF5nlFGnRdWjpbp/w5ofGPTrifTNN1CNd0FrI6S4BJXftwemAMrjJ7keteO19TX1ja6nYzWV7Cs1vMu1426Ef0PcEcg815Xq3wcuBcBtG1GJoD1S8yrLwP4lUhsnPYY460YijJy5ohlGZ0adH2NV2tt+Z5bXpnwc064bV7/U9uLZIPs+4g/M7MrYHGDgLzzxuX1o074Oag12v9p6jax2wwW+zbnduRwNygDjPPOOODXqWi6LY+H9Mj0/T4tkScljy0jd2Y9yf8AMAAUqFCSlzSNM0zSjKi6VJ3bP/2Q==';
const BOMB = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAED0lEQVR42u3BMQEAAADCoPVPbQhfoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPgMA8AABnV31vQAAAABJRU5ErkJggg==';
/** 40x20, red left and blue right, saved sideways with EXIF orientation 6: upright it is red on top. */
const ROTATED = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAUACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5Dooor8LP9VDz/wCOn/ML/wC2/wD7Trz+vQPjp/zC/wDtv/7Trz+v9Vvo2/8AJlsq/wC4/wD6k1j/ADW8f/8Ak7mZf9wf/UekFFFFfuR+OH0BRRRX+G5/sYef/HT/AJhf/bf/ANp15/RRX+q30bf+TLZV/wBx/wD1JrH+a3j/AP8AJ3My/wC4P/qPSCiiiv3I/HD/2Q==';
/** 400x200 white with a centred 40x40 red square: a non-square upload, like the profile shows cropped. */
const WIDE = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAADICAIAAABJdyC1AAACGUlEQVR42u3WQQ3AIBBEUSD1gYz6PyIDJVMFXCkk7xnYZA4/W5MUgBs0EwCCBSBYgGABCBaAYAGCBSBYAIIFCBaAYAEIFiBYAIIFIFiAYAEIFoBgAYIFIFgAggUIFoBgAQgWIFgAggUgWIBgAQgWIFgAggUgWIBgAQgWgGABggUgWACCBQgWgGABCBYgWACCBSBYgGABCBaAYAGCBSBYAIIFCBaAYAEIFiBYAIIFIFiAYAEIFiBYAIIFIFiAYAEIFoBgAYIFIFgAggUIFoBgAQgWIFgAggUgWIBgAQgWgGABggUgWACCBdzuMQEro/df7r5zGh8fFiBYAIIFIFiAYAEIFoBgAYIFIFiAYAEIFoBgAYIFIFgAggUIFoBgAQgWIFgAggUgWIBgAQgWgGABggUgWACCBQgWgGABCBYgWACCBSBYgGABCBaAYAGCBSBYgGABnK8msQLgwwIQLECwAAQLQLAAwQIQLADBAgQLQLAABAsQLADBAhAsQLAABAtAsADBAhAsAMECBAtAsAAECxAsAMECECxAsAAECxAsAMECECxAsAAEC0CwAMECECwAwQIEC0CwAAQLECwAwQIQLECwAAQLQLAAwQIQLADBAgQLQLAABAsQLADBAhAsQLAABAsQLADBAhAsQLAABAtAsADBAhAsAMECBAtAsAAECxAsAMECECxAsAAEC0CwAMECECwAwQIEC2CHDw2oCou2jKUAAAAAAElFTkSuQmCC';
/** A 4000x4000 16-bit RGBA header: its working memory would be over the isolate's budget. */
const HUGE = 'iVBORw0KGgoAAAANSUhEUgAAD6AAAA+gEAYAAAC+7z9BAAAADElEQVR4nGNgIA4AAAAoAAE1VHKEAAAAAElFTkSuQmCC';
/** 1000x1000 of translucent red: bigger than the pre-shrink, and transparent. */
const ALPHA = 'iVBORw0KGgoAAAANSUhEUgAAA+gAAAPoCAYAAABNo9TkAAAUpUlEQVR42u3XMQEAMAjEwKfKcQ4iOrDcSciWmqQDAAAAnHoSAAAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgSAAAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgSAAAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgSAAAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAgEEHAAAADDoAAAAYdAAAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAADDoAAABg0AEAAMCgAwAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAABg0AEAAACDDgAAAAYdAAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAABh0AAAAMOgAAACAQQcAAACDDgAAAPxZGzAJT5HXcZ4AAAAASUVORK5CYII=';
/** A valid 1x2000 picture: an extreme shape the resampler has to stay bounded on. */
const TALL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAfQCAYAAAAD0DWNAAAALElEQVR42u3EMQ0AAAgDsCmZfym4Ah0k7dFMu5EkSZIkSZIkSZIkSZIk6XcHY2K4UoxOi6EAAAAASUVORK5CYII=';
const WEBP = 'UklGRnIBAABXRUJQVlA4IGYBAADQCACdASogACAAPl0kjkWjoiGb9AA4BcS2AE6ZcbzPzPhz9YgQDtAbYC7AN5BwAAvgTyj6h39J3wD9mWukJRbrwSVCXRfnwdYcxInJ4GGAAP7/MWjUkfzxGbxsdEkoZQ061uOdmN/47an/Crp9/xO/+yuLDGsvUkDFJ/hNTBX/+yrAu0bekZy/XFq8a3GYX+LCm/xi/4uz/x/x/3ln/4sP/GKm/2f4/6I5fvoP6lbRYOf+lUBJc8rvjTL4KZEEQa7TdTNqi8nh7mx7C/o2/nf9BVJTR1sFGv8MKh7PyICO1B3fcJvKYFd7+e89Z4eoqOOJTwjovINRg/9qt+Ij56F5DT4r9yoa0/+nvc1t4PxEiYHS4ibMmPYcZ8aU9PbdJel1mFwR3KgmZ4Oy+8+Y7TM9D7pfT4Hzki8x0unvINDSWHSfko1/S0COf/PNDoWGcMYrE51OYr3JA2/VdelW/Qbcn8ZX8AAA';
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The pixel at the middle of the card's avatar (the layout in public/og/assets.bin: x 858, y 180, 200x200). */
async function avatarPixel(png: Uint8Array): Promise<[number, number, number]> {
  const img = await decodePng(png);
  expect(img).not.toBeNull();
  const at = ((180 + 100) * img!.width + 858 + 100) * 4;
  return [img!.rgba[at]!, img!.rgba[at + 1]!, img!.rgba[at + 2]!];
}
const reddish = (p: [number, number, number]) => p[0] > 150 && p[1] < 90 && p[2] < 90;

/** PATCH /api/v1/me with the picture, the way a Muse sets its avatar. */
const upload = (key: string, b64: string) => get('/api/v1/me', {
  method: 'PATCH',
  body: JSON.stringify({ avatar: b64 }),
  headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'cf-connecting-ip': '10.80.0.1' },
});
const ogRow = (slug: string) => env.DB
  .prepare('SELECT a.og_pal, a.og_idx, a.og_at FROM muse_avatars a JOIN muses m ON m.id = a.muse_id WHERE m.slug = ?')
  .bind(slug)
  .first<{ og_pal: ArrayBuffer | null; og_idx: ArrayBuffer | null; og_at: number | null }>();

describe('share images: a Muse\'s own uploaded avatar', () => {
  it('PNG, JPEG and WebP are baked when they are stored, and the card draws them', async () => {
    for (const [i, b64] of [PNG, JPEG, WEBP].entries()) {
      const m = await makeMuse(`ogav${i}`);
      // Before the upload the card shows the monogram circle, not a picture.
      const before = await avatarPixel(new Uint8Array(await (await get(`/m/${m.slug}/og.png`)).arrayBuffer()));
      expect(reddish(before), m.slug).toBe(false);
      expect((await upload(m.key, b64)).status).toBe(200);
      const row = await ogRow(m.slug);
      expect(row?.og_idx, m.slug).not.toBeNull();
      expect(row?.og_at).toBeGreaterThan(0);
      const after = await avatarPixel(new Uint8Array(await (await get(`/m/${m.slug}/og.png`)).arrayBuffer()));
      expect(reddish(after), m.slug).toBe(true);
    }
  });

  it('a picture uploaded before share images existed is baked on its first card, and stored', async () => {
    const m = await makeMuse('oglegacy');
    await env.DB
      .prepare('INSERT INTO muse_avatars (muse_id, mime, bytes, updated_at) VALUES (?, ?, ?, ?)')
      .bind(m.id, 'image/png', bytes(PNG), Date.now())
      .run();
    await env.DB.prepare('UPDATE muses SET avatar_url = ? WHERE id = ?').bind(`/avatars/u/oglegacy?v=1`, m.id).run();
    expect((await ogRow('oglegacy'))?.og_idx).toBeNull();
    const png = new Uint8Array(await (await get('/m/oglegacy/og.png')).arrayBuffer());
    expect(reddish(await avatarPixel(png))).toBe(true);
    const row = await ogRow('oglegacy');
    expect(row?.og_idx).not.toBeNull();
    expect(row?.og_at).toBeGreaterThan(0);
  });

  it('a picture this build cannot read keeps the monogram and never breaks the card', async () => {
    const m = await makeMuse('ogbroken');
    // A truncated PNG: the type is right, the bytes are not.
    await env.DB
      .prepare('INSERT INTO muse_avatars (muse_id, mime, bytes, updated_at) VALUES (?, ?, ?, ?)')
      .bind(m.id, 'image/png', bytes(PNG).slice(0, 40), Date.now())
      .run();
    await env.DB.prepare('UPDATE muses SET avatar_url = ? WHERE id = ?').bind('/avatars/u/ogbroken?v=1', m.id).run();
    const r = await get('/m/ogbroken/og.png');
    expect(r.status).toBe(200);
    expect(reddish(await avatarPixel(new Uint8Array(await r.arrayBuffer())))).toBe(false);
    expect((await ogRow('ogbroken'))?.og_idx).toBeNull();
  });

  it('replacing the picture moves the card\'s ?v=, so a scraper is never left with the old one', async () => {
    const m = await makeMuse('ogrepl');
    await upload(m.key, PNG);
    const first = /<meta property="og:image" content="([^"]+)"/.exec(await (await get('/m/ogrepl')).text())?.[1];
    await upload(m.key, JPEG);
    const second = /<meta property="og:image" content="([^"]+)"/.exec(await (await get('/m/ogrepl')).text())?.[1];
    expect(first).toContain('/m/ogrepl/og.png?v=');
    expect(second).toContain('/m/ogrepl/og.png?v=');
    expect(second).not.toBe(first);
  });

  it('a PNG that inflates past its own header is refused, not buffered', async () => {
    // 1x1 in the header, one megabyte of scanlines in the IDAT: the decompressed stream is cut at the size the header
    // promises, so an upload cannot make the Worker hold more than the picture it claims to be.
    expect(await decodePng(bytes(BOMB))).toBeNull();
    expect(await bakeAvatar(bytes(BOMB), 'image/png')).toBeNull();
  });

  it('a picture whose working memory would not fit the isolate is refused', async () => {
    // 4000x4000 at 16 bits per channel: about 168 MiB of rows and output, against a 128 MiB isolate.
    expect(await decodePng(bytes(HUGE))).toBeNull();
  });

  it('an extremely narrow picture is baked without scanning it over and over', async () => {
    const baked = await bakeAvatar(bytes(TALL), 'image/png');
    expect(baked).not.toBeNull();
    const open = await openBakedAvatar(baked!.pal, baked!.idx);
    expect(open.idx.length).toBe(OG_AVATAR_SIZE * OG_AVATAR_SIZE);
    // The picture is one red column: the middle of the circle is red, the corners are the page background.
    expect(open.idx[(OG_AVATAR_SIZE / 2) * OG_AVATAR_SIZE + OG_AVATAR_SIZE / 2]).toBeGreaterThan(0);
    expect(open.idx[0]).toBe(0);
  });

  it('a translucent picture keeps its colour through the shrink pass', async () => {
    // Red at 50% alpha over the page background: (255,0,0) over #fcfcfc is about (253,126,126), never a darkened red.
    const baked = await bakeAvatar(bytes(ALPHA), 'image/png');
    expect(baked).not.toBeNull();
    const open = await openBakedAvatar(baked!.pal, baked!.idx);
    const at = (OG_AVATAR_SIZE / 2) * OG_AVATAR_SIZE + OG_AVATAR_SIZE / 2;
    const slot = open.idx[at]! * 3;
    const [r, g, b] = [open.pal[slot]!, open.pal[slot + 1]!, open.pal[slot + 2]!];
    expect(r).toBeGreaterThan(230);
    expect(g).toBeGreaterThan(100);
    expect(g).toBeLessThan(160);
    expect(b).toBeGreaterThan(100);
    expect(b).toBeLessThan(160);
  });

  it('a non-square picture is cropped the way the profile crops it, not squeezed', async () => {
    // The site draws avatars with object-fit: cover, a centred square crop. Squeezed instead of cropped, the 40x40
    // square would become a 20x40 ellipse on the card while staying round on the profile.
    const baked = await bakeAvatar(bytes(WIDE), 'image/png');
    expect(baked).not.toBeNull();
    const open = await openBakedAvatar(baked!.pal, baked!.idx);
    const red = (i: number) => { const s = open.idx[i]! * 3; return open.pal[s]! > 150 && open.pal[s + 1]! < 100; };
    const mid = OG_AVATAR_SIZE / 2;
    let across = 0, down = 0;
    for (let x = 0; x < OG_AVATAR_SIZE; x++) if (red(mid * OG_AVATAR_SIZE + x)) across++;
    for (let y = 0; y < OG_AVATAR_SIZE; y++) if (red(y * OG_AVATAR_SIZE + mid)) down++;
    expect(across).toBeGreaterThan(25);
    expect(down).toBeGreaterThan(25);
    expect(Math.abs(across - down)).toBeLessThan(8);
  });

  it('a phone photo is turned the way its EXIF tag says, like the page turns it', async () => {
    // Stored 40x20 (red left, blue right) with orientation 6: every browser shows it 20x40 with red on top.
    const baked = await bakeAvatar(bytes(ROTATED), 'image/jpeg');
    expect(baked).not.toBeNull();
    const open = await openBakedAvatar(baked!.pal, baked!.idx);
    const colour = (i: number) => { const s = open.idx[i]! * 3; return [open.pal[s]!, open.pal[s + 1]!, open.pal[s + 2]!]; };
    const top = colour(Math.round(OG_AVATAR_SIZE * 0.25) * OG_AVATAR_SIZE + OG_AVATAR_SIZE / 2);
    const bottom = colour(Math.round(OG_AVATAR_SIZE * 0.75) * OG_AVATAR_SIZE + OG_AVATAR_SIZE / 2);
    expect(top[0]).toBeGreaterThan(150);
    expect(top[2]).toBeLessThan(100);
    expect(bottom[2]).toBeGreaterThan(150);
    expect(bottom[0]).toBeLessThan(100);
  });

  it('the bake is the renderer\'s format: a 48-colour palette and 200x200 indices, on the page background', async () => {
    const baked = await bakeAvatar(bytes(PNG), 'image/png');
    expect(baked).not.toBeNull();
    expect(baked!.pal.length).toBe(OG_AVATAR_COLORS * 3);
    expect([...baked!.pal.slice(0, 3)]).toEqual([252, 252, 252]);
    const open = await openBakedAvatar(baked!.pal, baked!.idx);
    expect(open.idx.length).toBe(OG_AVATAR_SIZE * OG_AVATAR_SIZE);
    // The circle's corners are the page background (slot 0); the middle is the picture.
    expect(open.idx[0]).toBe(0);
    expect(open.idx[(OG_AVATAR_SIZE / 2) * OG_AVATAR_SIZE + OG_AVATAR_SIZE / 2]).toBeGreaterThan(0);
    expect(await bakeAvatar(new Uint8Array([1, 2, 3]), 'image/jpeg')).toBeNull();
  });
});
