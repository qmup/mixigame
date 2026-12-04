/**
 * memory_vision.js - Flexible Memory Card (Lật Thẻ) Board, Grid Size (C×R), State & Icon Detector
 * Automatically detects the card board (tight crop or full browser window), infers flexible grid size
 * (4×4, 4×5, 6×4, 6×5, 6×6, 8×4, 8×5, 8×6, etc.), classifies card states (back, flipped, mismatch,
 * matched, transition), and recognizes all 20 MixiGame icons across every card background color
 * plus returns normalized descriptors for unknown/custom icons.
 * Works in Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MemoryVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // --- Metadata for all 20 built-in MixiGame Memory Card Icons ---
  const ICONS = {
    heart:     { id: 'heart',     name: 'Trái tim',    emoji: '❤️',  color: '#fb4b6e' },
    star:      { id: 'star',      name: 'Ngôi sao',    emoji: '⭐',  color: '#facc15' },
    trophy:    { id: 'trophy',    name: 'Cúp vàng',    emoji: '🏆',  color: '#f59e0b' },
    hourglass: { id: 'hourglass', name: 'Đồng hồ cát', emoji: '⏳',  color: '#10b981' },
    clover:    { id: 'clover',    name: 'Cỏ 4 lá',     emoji: '🍀',  color: '#22c55e' },
    snowflake: { id: 'snowflake', name: 'Bông tuyết',  emoji: '❄️',  color: '#7dd3fc' },
    shield:    { id: 'shield',    name: 'Khiên xanh',  emoji: '🛡️',  color: '#3b82f6' },
    crown:     { id: 'crown',     name: 'Vương miện',  emoji: '👑',  color: '#fb923c' },
    anchor:    { id: 'anchor',    name: 'Mỏ neo',      emoji: '⚓',  color: '#2dd4bf' },
    gift:      { id: 'gift',      name: 'Hộp quà',     emoji: '🎁',  color: '#f43f5e' },
    fire:      { id: 'fire',      name: 'Ngọn lửa',    emoji: '🔥',  color: '#f97316' },
    rocket:    { id: 'rocket',    name: 'Tên lửa',     emoji: '🚀',  color: '#38bdf8' },
    lightning: { id: 'lightning', name: 'Tia sét',     emoji: '⚡',  color: '#fde047' },
    music:     { id: 'music',     name: 'Nốt nhạc',    emoji: '🎵',  color: '#e879f9' },
    key:       { id: 'key',       name: 'Chìa khóa',   emoji: '🔑',  color: '#eab308' },
    moon:      { id: 'moon',      name: 'Mặt trăng',   emoji: '🌙',  color: '#fcd34d' },
    diamond:   { id: 'diamond',   name: 'Kim cương',   emoji: '💎',  color: '#22d3ee' },
    bomb:      { id: 'bomb',      name: 'Quả bom',     emoji: '💣',  color: '#94a3b8' },
    sun:       { id: 'sun',       name: 'Mặt trời',    emoji: '☀️',  color: '#fbbf24' },
    gamepad:   { id: 'gamepad',   name: 'Tay cầm',     emoji: '🎮',  color: '#a855f7' }
  };

  const ICON_IDS = Object.keys(ICONS);

  // Quantized 10x10x4 (RGBA foreground-segmented) templates encoded in base64 (400 bytes each)
  const RAW_TEMPLATES_B64 = {
    _back:     'ChUbAw0rNwUYPk0QGEhaGB9lfB0ZSVojGUdYGRMxQwUPGSMDBAcJAAAAAAAGISoRED9OIhlpgzkYb4dGEkpbLAwzPSwRN0YNEiEtBQoTGgIAAAAACiYvHhNIWjEXY35DHGmDTRU+UEERRVYmDzFBBgsUHAQHDBEBAAAAAAwnLw4ZNEIsKDxOPUhQbEI7LEBILSg4HgsUGwILFBsCBAYJAAAAAAAbChIFNRckJ2wxUVJsMVBvQh0xVDMRHzopFycNBw0SAQAAAAAAAAAAKA4ZIEkZLkFqMUxwajFLiUoiOGdAHS5FLiw9FgwVHQUDBgkAAAAAACAYHSE/LDhFR1Jbb0lYYHQ8PUpDJzg8LRpARxQLFRwEAAAAAAAAAAAKJyMjFk5HNiFza0UkeW9OE0hCNxJLRDIRNDYPCA0SAQAAAAAAAAAADi0sIyFgYTwhbmdEI3NsQRNGQjsRSEIoFDc9Bw8bJQQAAAAABw0SARIyNA4iXWAiGk1HKx1UUiMaQkkUEzc8CBIgLQIOGiQCAAAAAA==',
    anchor:    'AAAAAAAAAAAAAAAAGLGeIRrBqUgUsp02CIp8CgAAAAAAAAAAAAAAAAAAAAAAAAAACYh6FBi3onoXt6KnF7WhlRa3oT4AAAAAAAAAAAAAAAAAAAAAAAAAAAuJfBcauqWMGMWuvRa/qaMYu6ZDAAAAAAAAAAAAAAAAAAAAADWYjRV539Q3Xd/PeUPizs9K3sygduHUT2/QxiMAAAAAAAAAACKklg0un5Imd9zRS3js33ZW5tW+XuHRmX7g1WRVvbJFEI6AEgBiWgIZyLBrGL2nkQ6FeiMUcmcaIubLgBnpy0AHNDIDHL+rXRa+qKoMtqA5FcSufhO6pasNh3srFHJnGiLlyoEY5MhBBzQyAxfHsmEUwq29DrejRBa0olMTtKGmDragdA+7pFgZ17ycDcWsdAm3oVkPwKuTEb2pdhGtnhgNVE0PGLGhSxS1oXwUsZ6SGMOtqBO2op4Ps6CGEbuoYRe5pxwAAAAAAAAAAAAAAAALQj4HIZiPKSirnzkloJcyHIuEFAIwMAEAAAAAAAAAAA==',
    bomb:      'AAAAAAAAAAAAAAAAAAAAAAAAAAA/OAwNfnAWMIuKJEp6jy04MFshCwAAAAAAAAAAAAAAAF54kSRqb2FQkX8zfpmJJpSkpzW0oLA+mmyINCcAAAAAMVpnDT1bbi1PaH9+WWhvsHZ0UJ6Bgjpama9MVKm9TkpuhDAROFtqIExpfGJfdo2KWm+InERac3w1TmZYNVJmQD1ebhgAAAAAAAAAADdXaERXb4STZ3iRnWVOY5RTMkV3KCtDSDJMYV46WWtDAAAAAAAAAAA1UmVHN0hhSEI5TXmfMz3VmjQ+3EkvQnovRVtgOVNnTgAAAAAAAAAAN1RmQSU6UEoxKz9ZjTNAmIs1QZpFMERdL0dcWThVZ0sAAAAAAAAAADZYaC4xTWBkKD1UTR0rRDweLUU7KkBWSzNSZFs3W2wrAAAAAAAAAAA0W2kNN1hpNDNRZDsqSFowKklbMjFQYj83V2kxHDA2BgAAAAAAAAAAAAAAAAAAAAAWLTIDGS81ERkwNhEWMDUEAAAAAAAAAAAAAAAAAAAAAA==',
    clover:    'A4o3LQiqRGQJt0p4B6JAYQR+MEMHnUBVCbdKcgivRm0Elj05A2QwBwexR4cGyU/hBdJR8gW+Sd0GqUHDBr5L1AXRUvAFzVDrB7ZJpAqSPjMLwlCzCdpW/wXcVP8OzlP/GsRY/xLSWv8G21X/B99V/wrIUNMMnkVTDa5Jmwy9S/kJvUj/NM1p/2bik/8+03X+Cr5K/gq+SP8MsUe7CZNBOwqcPZgIrkH5BrNC/zXHaP9v4pn/Q852/gm1RP4HsD//B547uQSANDkIqEC3Bb5F/wHARP8ItEP/Eq1I/wy5SP8BwET/AsBF/wWrQdUIjTpVDaNCdQqwRdUHskTsB6hAzAqbPa8IpT7SBq5A+geuQuUHokCUB4g5LBSTRx0Qm0RVDqBEbA2YQ00MgTsvDY0+gQySPuQLkD6rC4k/NAAyGgMAAAAAAAAAAAAAAAAAAAAAAAAAABCIRy4OhkWCDYNEZwtzRhMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFoNWGBWAVCIRdE0KAAAAAA==',
    crown:     'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGc9LRdnPCsiRkQvBjBKLg6hj0Rnmo5ETgAAAAA5TUcKN0xDFjNNPwiTPytomT8nl3M+ISw7SCkmp30yuKJ+M4sAAAAAV3JrS1d1cYlPa2cunEshe7RdGfCgXxKZc0kVhbdwDeGrag27dUoWcZ5wJsKLcj3LW1dDPJxfGnjSgg7/1oYJ9rltDPPjhQ3/0XoN97VuC/XgjAj/u3MNzWk+Fj6fZBSX444I//2mBf/9pAb/+IIO//qMDv/8pgT//aYG/753Du10QhNYo1sPmdZ1Cf/lgQj/5IEI/+N5CP/jewj/5YEH/+aBCP+zYw78fkYUZJZPFI64Ww79wV8L/8FeCv/BXgr/wV8L/8FfC//BXgv/oVMR73xGF1mKUR80p1oZZK9eFWavXhRmr14UZrBeFWawXhZmr14WZpNVGVlwSB4fAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    diamond:   'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAYh6QeWb/QWI/m7GaW5+xmlObrZnvY5WY/qMNHAGCHEAAAAAAGY4ITKa7HhlPX5/CO8Pb/ovT3/6D09/9z4fH/Lrfb3A+PumUAL0AHSaO5UE/O4d1Z6Pj/eu/7/470/f+K8f3/YOD3/zfM8P80r9HKOIuhNVivxjxLx+HCRNv3/0De/P893P3/ONj9/y/Q+/8qv+v9M6vOsEaXqikAAAAAHpa7OyGv2LMdxPL2F87+/w/I/f8LrubrCZDDlgZ4oigAAAAAAAAAAAAsPAQTfag2FaPRpxS87fQNsebmCZDDggVnkR8AAAAAAAAAAAAAAAAAAAAAAAAAAA17pDMTmMiTDZHCcwdvmRgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACLD0EDGWMFwdhiA0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    fire:      'AAAAAAAAAAAAAAAANEU3CXM9G0x7PRlwaD0eJAAAAAAAAAAAAAAAAAAAAABCRDMLWz8nK109IlmgQhO4wUYM5ZlAE5ZiOyAyFyMcAwAAAABIQikLhjwVT5I6EqeDOBPTvUUL8vZTBP/MSQr0k0AUoGc8HS0AAAAAeDkYQa9BDrvORQb4uz4G/9NRB//7XwP/9FMD/8VHCumNPRR+Q0MtFJs+EYHSSQj391QC/+tdA//tiwT/9okE//lfA//oTwT/rUIOxGc4HEGyRA+m7E8E//tpBP/5pwn/+tcQ//jODP/3iQT/+VYC/8JHCu2ANhJkq0IQluJNBv/8fAb/+8cf//vqVP/64jj/+JcI//RXA/++RwvieDYVWok9FWa/Rw3n8XAK//u+KP/87Wb/+9lE//aJC//WTgj9oUEPrmY0Gy1YOSAilEAWcbhSE7zOehvi3Zwq5tSLHubBXhDRokMSmHk6FEMgHBYIAAAAACUdFAtdOx83hjwXXKlBEGCWPg9gbjkZSkk7KRsSIBoCAAAAAA==',
    gamepad:   'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXCzoGQh+NOUscm1pJHptnSR+aaUgdmmZJHZlmRyGWYT8hiDQZDDkFPxuLTmYuuN+EQ9D/eS7V/3gn3v91Kdn/iCvA/4ErxP9dJbbHOx2DM08bo4GLRtv/un7x/5pM8v+KMfr/hE7t/55wt/+RY87/ZznQ80YZk1xLGJ11ei7a/ZNE7f92MNPYeCzeqng+162MXLTjklHa/24u0exBGYxUORWCQF8kucZoJsPFQR2LWSIoYhYhHWUZTBufbWwny9BgJLiwMRhyKhYIOAUrIXInKB5uJBEINAUAAAAAAAAAABMJNgcqIHIpLCB0JRQGMgUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    gift:      'AAAAAAAAAAAAAAAAAAAAAAAAAAAUKhwCEykbAwAAAAAAAAAAAAAAAGkrRBd3NzhFm28mf62GHY+ZcxRppYAcfKqCII6QVShdbihAL1wxRw2jI0lyxCtK1ddQQvjjczP/0I8W9dqCIfnhYTj/0T5E5bImTMKJI0VHoyBHidsfTv3xH1H/8UJF//eoG//ydyb/7SJK//AgUv/FIU3sgiREU4IYO17JDUDy8wZD//MvO//4ohf/82sg/+8KPv/yCUb/uhJCylAyRjGEGDtU0Q1D7f0HRv/7Ljz/+6EX//hrIf/4CT///QhH/8ISQ8NJNkcqhBg7U9INQ+z9B0b/+y49//uhGf/3aiH/+Ak///wIR//DEUPCSjVHKXYbOjizEUDEzw1C7NEtPu3ZiCjs0lwr7M4OPerQDUTmqRRCmkY2RhZNJjkMdho7PIcWPFOPLD5UpWVAU5tHPFOMFTlRjBI9TXgZPikAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    heart:     'AAAAAAAAAAAbJCcHGyQnCRkmKAIbJCYFHSMmCx4iJwQAAAAAAAAAAGolPhqQLkxhrURhkK5CX5abKElzqCtOgrgyVpqlKU1/fiNEOCIeJAWdME9sxlh06eN0jf/nWHf/1Ddb9t41XPrvOGH/2y5X+qklSrl1JEEzvzpcmfJsiP/7cIv//VBy//1Ga//+Pmf//jhj//wxXf/CJUz4hhw/YLs1WIvrSGv//U1v//9Fav//P2f//zdj//4wXv/5KFj/vyBK5n4dPlKMJkZFvzFV0vE9ZP/+PGT//jVg//4sXP/8Jlf/1x9M8JsdQoReJz4TTCs8DJAlRlrILFPQ7jFb//wtWv/3JFX/2B9N+aceRKFjIjslAAAAAAAAAABEMEIKkSREUrUlS7bRIU7xyB5L150dQ4h1ID4vAAAAAAAAAAAAAAAAAAAAABgcIwJlITsqmBpCZJAcQklDMkMNAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    hourglass: 'DI1fMgqTYIcLlmGqDZZiqg6WY6wNmGSpDZhjqgqTYacIjV5WA2pNBROSZigXnGucO7J59Gq9cf99tVz/drto/0y2ef8eonPKCo9iTwNqTgQKOS0EH5RvRVe7hbikzHT32cdO/7vPbP91xofTLaJ9YgZ7Wg8AAAAAAAAAAARBMAwpnHFWart8x5vNffx5wX/lQqp7fAZ+YhMAAAAAAAAAAAAAAAAAAAAAC3RbGT2whYxbyZ3zRLSKrg+EXjoAAAAAAAAAAAAAAAAAAAAAAAAAAAyBXCRSuIicdtGY91e5g7Yek2dCAAAAAAAAAAAAAAAAAAAAAAR5XBI1onRtgr902r/OaP+Vw27rUaxzkAl+WiIAAAAAAAAAAAJALggnoXZTYr2AyqvFYP/ZuzT/wcVT/37CduE2qnt0BoRfEwAAAAAUk2c0HKJwrECzdPhjtWP/aq5S/2exWv9MtG//JKl10QySY1kIbE8HFZVpLA+caGwLoGeADZ9ogA2fZ4ALnWeACp5ogA2daH4OlmRGCGxPBw==',
    key:       'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADpNKQp8ZxNBlngMZ4RsEF9fVxgrAAAAAAAAAAAAAAAAAAAAAAAAAACJcBlQrY8U0qiPGeiwlRfpo4gTt0VVKRoEYFwBAAAAAAAAAAAAAAAAnn8cgrycFvqCdh7XtqAb5MGcEP5eVR5bHVhLBQAAAAAAAAAAAAAAAIpzIkyvkRvNrJAY57WYFeKziRPpq30UwolpE2loWBhIaFsdLQAAAAA2TyYJg24iOaeEIFmTdhtSgGYaUbOEGbK1hBPfwZAP4KN8E6RVUiYcAAAAAAAAAAAAAAAAAAAAAAAAAABuXSQtqIIcn9SeE/O0hRLWY1QbPQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHZjIiegfBt+nHYaq25aGj8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP00sCFxXKBxFTicMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    lightning: 'AAAAAAAAAAAAAAAAAAAAAGxUFihnVBxhY1UiLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHFYGCqdfCKfk3QhwW9VGEEAAAAAAAAAAAAAAAAAAAAAAAAAAFVPIheafiKJyao577KaOcFeVBs0AAAAAAAAAAAAAAAAFCYYAnZeFDKfgxyO1L5A5eXTVf+4pDrZooEVhKl3DGaCXxdFUlYtDmFXJC6NbRmvwZsh9ubORP/t3ln/5dJP/9GvKf+kexLfdlsZdlJWLRJgWCYwiG8firCPJJyzmS7U4c1S//fqXf/MszTkinUdfVVQIR8AAAAAGygcBBsoGRAtRy4amYIpos6wNv/HrjPZm4EgcFFRJBgAAAAAAAAAAAAAAAAAAAAAQ0snIpt4G7Sphh3PgGoaYE5QIQ0AAAAAAAAAAAAAAAAAAAAAAAAAAFFRLEJ0XB+gfmUgYExOIhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABXVjIeWlMrMEhOLw0AAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    moon:      'AAAAAAAAAABDTyIVa18YOI5oDkqNZhVPdWUlMz9eNwYAAAAAAAAAACEkGgZkXRs6kn4YjrCTG8algRjFhGcai21jJ0lEXTcMEiocAQAAAAB0Yxw1oY0atsqsGfTCoRzZo4kheW5mKDJqaiZCgXcjampnGkI+WykLoYccdNa7HPnPtRv3kHoagU5aKA9hZjYej4Y0l6+cOOmRhS+bVGItILmfH4vszB7/tqMc5VhZHFQAAAAAGSsXCISDOWWckTuwhoA1bSxRMQ6wliF/4sQh/bmkG+tmXBZcAAAAAAAAAAAiMBoHOmI9EzhhPg8WKRwCjnojS8CnI9LJrB79moAWpmRWFC8WJRYEAAAAAAAAAAAAAAAAAAAAAGhgLAuVgCVQtJomq6uKH9WVbxm0f18XhGpcH1NRWi4UAAAAAAAAAAAAAAAAGCQYBWdmLiiTeCZdo3UddoNiGIdmWyBiUVouFwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABIjHAITJBoGEyUaBAAAAAAAAAAAAAAAAA==',
    music:     'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEiMwADtAchM8QHcdN0F2CgAAAAAAAAAAfzayIJctw1KlKMtppSjLhasn0I2kKMeimirAqokwtUIAAAAAAAAAAJMvvnCpMszipkHG7qhPyfioWMn2rFXK/K0/yvyaMb1nAAAAAAAAAACfMMOMtUnR8Zhxt8mZgbaYrZPIfq11yampRMnroC/EZAAAAAAAAAAAoC3Ei7ZB1dSOcLRwWnGEIDFRaQmFL61WnCnB26IoyGNAOG4OVS11N5Qks6ylJcjGbDidQGgzhUaXRaqkuEvE16k4vO6OKqpgjjyiWLNOwLbASM/mpjS9xl82i0CBOZeGwVPL+ell6/+3ScLeeSmQTKREs4/WX9771mDf9p1Br6ZMNHUqgTyXTK1Nu528VMennUOtdG0qhh2JP6BGqE23iJ5Jr35vOIs9GhwzBhoaMAUvFTwTMRM9GikSNw0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    rocket:    'AAAAAAAAAAAAAAAAb0NXIZs/XFqSPlo6OUZRBgAAAAAAAAAAAAAAAAAAAAAAAAAAYEBWG6Q9XITMOV/jvzlds508WTUAAAAAAAAAAAAAAAAAAAAAAAAAAIlYb1W9VHPb3k51/9VTdvO4WXN4LUZRBAAAAAAAAAAAAAAAAAAAAACpo7Bul6K68XCgxv+Op8b/mJerojJKXRcAAAAAAAAAAAAAAAAaJi0FtsvQfHe/2PgkteT/VsHm/4Cpvbw8UGQzAAAAAAAAAABeL0QZbCtKWaaYp76w0+H/h9Dq/6Xb7v+ep7XhYDpTg3MnRC4mHSQIeB9CZYgeRdGTVnPHtbmvuby4le2/v6jQjHiFwIAlSNaJHUScYShGNHodPzuKGUFofiBGPot/N0iyjijJo4QniVs2QTiFHUJfhRtDWGAlRSIAAAAAAAAAAAAAAABnby4amooyb5mFLEIGJBYBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEiQUA01yUBNUdlAHAAAAAAAAAAAAAAAAAAAAAA==',
    shield:    'BSY4AgMlRxEJSpYxCU2tWwxRu4ULULZ8CEujSQxKiBsIJkQIAAAAAAtQskoLVsWUDF3Uuw1h3+ARZuT7Fmrf9RRm2M8OXdGnC1O9iAtPqjYMVcSfDGHl/w5r+P8Pb/7/Fnb9/yeE+/8tg/X/Infw/xFg1/sNU750DFnRpg9o9f8Qbv3/EG/9/xh2/P9Nmff/dLD1/0aU9/8Yaub/D1bNeg1a1KARafL/MoL3/0eO8/8/ivL/kMD2/47C+P9Ck/n/GGvm/w9Wz3cOWM6MEGfs+DOG+v9+s/b/psv0/3Sy+f87k/v/JoL8/xZl3fUOUbpqDVG4ZQ9g3N0RbfX/K4D6/02X+v84kPv/KIf8/xx08f8SXM7FC0mhPwdJmSYNVsKIEGLf3hBq9P0VdPz/I4D8/x1y7PsTX9PLDlO6YQlGhQ8GIjoDCUifIg9VvmcRXtapFGbjzhho38UUXdCNDk+xRgZElBAAAAAAAAAAAAAAAAAEI0sQDUmMKA5NokQMS5s7CUmHEQQhNgEAAAAAAAAAAA==',
    snowflake: 'AAAAAAAAAAAAAAAAAAAAADjA6Sk4vugpAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHKMoEBOrs+mRKjJnmuHmDMAAAAAAAAAAAAAAAAkeZ49KJW/dluw0F95l6lTZLXOrmC0zKdceoxLUqe/XCOVu3Ukhqw3MpK6NFOw07R2v9nmWLLPoy6jzLcuosu1SabDnHC5z+ZKosLPLYuuQw4vUgF1mKlNbKa7kS+cxMxCsNf5Ra7U/DCdxMltqL2PaYibXi9NYg4jiKkoPZy8jWCwyLBGnr6XSrTXu0+32rhFnr+NYq7DrjiVs5kkja8pKoSmTS+dxJBgsM9/c5WkTnbF2Jh90eWQkLjFMGa2znMwn8SPM5q/QTV7nhY4gKMaZ4KaFE9rgT5etM+iYr/alnmaqh+z0OIKQIauGkCGrhQAAAAAAAAAAAAAAAAAAAAANabLPzWmyz8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAk8WgoJPFoKAAAAAAAAAAAAAAAAAAAAAA==',
    star:      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACEkFAV4TRpDc00cNAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB2VBw7sIEfxqJ3HqVbRyEgAAAAAAAAAAAAAAAAbEkeN5ZcE2SwdxZxuIgfveW+LfrUrCjuqXwdpq5yE2qFVxdhYEomJGlJHmaobBbp25sU/+7CKv/83Tz/99U3/+e3I//QjhD/lmIWzl9LJTomJBQGkmEfYMyGFN76vyD//tY3//zQMP/yrxX/uHYQxIFWGj4AAAAAAAAAAEdFLCazbBO5+qUV//arHP/3qhj/65MN/6BaEYkjIRIFAAAAAAAAAABfRiU1pl8Xv9N6EcS9cBKgxHMTqcxyENaZVxiZN0MqDQAAAAAAAAAAZkglIX9LIFl0SSAxOUcuCldGJhN+Th5Ffk0fTzdDKQ8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    sun:       'AAAAAAAAAAAAAAAAAAAAADhVLA81VC0HAAAAAAAAAAAAAAAAAAAAAAAAAABJXCQMTV4kDAAAAACpjyZWnIUgNREoFAMzNxINNDQOBQAAAAAAAAAAkYUtOJuGJXeDbB49oH4glI5wGXSJeCFPooslbIyFMBkAAAAAAAAAAImCNxeXeSKMs40f0tKwIebOpQzfqYQWxpl+JmZPSRwGAAAAAIZ9J0iYgiN8pnwasea9Hvz75TH//dgF/9CjCvGKaRqiloEmeoR8LjuYjTIrqpIvSp54HpHYqRH6+tQK//nPB//ClQ7rhWgdfq2SOEiZjj8iAAAAAI1+JzKQeiSUq4Mgl8meGMfDlxW4nnofnZZ/J312dC4cAAAAAAAAAACSgys1m4cqU5iMOgyegyR9inUgU6SKNRyfiS9Sc3MuHwAAAAAAAAAAAAAAAAAAAAAAAAAAnootP4V5JikAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    trophy:    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwTy8HVk8dJV9NFjNgThMzYE0TM11NFzNWTRsVAAAAAAAAAACPeiBLg28bh6F5D73DjwjMw48JzMOOB8y4gwjMi20To31yHml4cR8imX8gpY5yGczDkw3p/cQK//vVOv/8yx7/6awF/5p3EdKKeB7AgHYkV4t9KFiEcyOcuIwU4Pi/Dv/81z3//M4i/9+lCfeTdRi9gHYldXp2LiAAAAAAAAAAAHplIjuoghmh15wO68aSEMyeehhjYlMfEAAAAAAAAAAAAAAAAAAAAABrUCA3gFQVp6pqDeufYw7Mf1MTZi9FMgoAAAAAAAAAAAAAAAAAAAAAcFMeK4dZGXySXReIkl0Vhn5VF1QvRTIKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=='
  };

  function decodeBase64ToFloat(b64) {
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    } else {
      throw new Error('Base64 decoder unavailable');
    }
    const out = new Float32Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] / 255.0;
    return out;
  }

  const TEMPLATES = {};
  for (const key of Object.keys(RAW_TEMPLATES_B64)) {
    TEMPLATES[key] = decodeBase64ToFloat(RAW_TEMPLATES_B64[key]);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  /**
   * Compare two 10x10x4 soft foreground-segmented descriptors.
   * Lower is closer (same icon typically 0.08..0.24, different icons 0.36..0.90).
   */
  function softDist(f1, f2) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < f1.length; i += 4) {
      const a1 = f1[i + 3];
      const a2 = f2[i + 3];
      const wm = a1 > a2 ? a1 : a2;
      if (wm < 0.05) continue;
      const wmin = a1 < a2 ? a1 : a2;
      const dr = f1[i] - f2[i];
      const dg = f1[i + 1] - f2[i + 1];
      const db = f1[i + 2] - f2[i + 2];
      num += wmin * Math.sqrt(dr * dr + dg * dg + db * db) + Math.abs(a1 - a2) * 0.85;
      den += wm;
    }
    return den > 1e-6 ? num / den : 9.9;
  }

  /**
   * Detect the card grid bounding box [bx0, by0, bx1, by1] in either a tight crop
   * or a full browser window screenshot (skipping any top HUD bar & outer margins).
   */
  function detectBoardBox(data, w, h) {
    const getPx = (x, y) => {
      const p = (y * w + x) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // 1. Horizontal edge projection across full width (to separate any top HUD bar from main grid)
    const hy = new Float32Array(h);
    const stepX = Math.max(2, Math.floor(w / 180));
    let nx = 0;
    for (let x = 4; x < w - 4; x += stepX) nx++;
    for (let y = 2; y < h - 2; y++) {
      let sum = 0;
      for (let x = 4; x < w - 4; x += stepX) {
        const p1 = ((y - 1) * w + x) * 4;
        const p2 = ((y + 1) * w + x) * 4;
        const g = Math.abs(data[p2] - data[p1]) + Math.abs(data[p2 + 1] - data[p1 + 1]) + Math.abs(data[p2 + 2] - data[p1 + 2]);
        sum += g < 70 ? g : 70;
      }
      hy[y] = sum / Math.max(1, nx);
    }

    let hyMax = 0;
    for (let y = 0; y < h; y++) if (hy[y] > hyMax) hyMax = hy[y];
    if (hyMax < 6) return null;

    // Group active horizontal rows into contiguous vertical bands (bridging card interior gaps up to 24% height)
    // A card grid has strong horizontal border lines every row (spacing <= ~26% of board height),
    // whereas a top HUD bar is thin (<12% height) and separated from the board.
    // To robustly isolate the card grid band, compute local card-presence per row using vertical edge density!
    const rowCardPresence = new Float32Array(h);
    const stepX2 = Math.max(2, Math.floor(w / 220));
    for (let y = 2; y < h - 2; y += 2) {
      let edgeHits = 0;
      let total = 0;
      for (let x = 4; x < w - 4; x += stepX2) {
        total++;
        const p1 = (y * w + (x - 1)) * 4;
        const p2 = (y * w + (x + 1)) * 4;
        const g = Math.abs(data[p2] - data[p1]) + Math.abs(data[p2 + 1] - data[p1 + 1]) + Math.abs(data[p2 + 2] - data[p1 + 2]);
        if (g >= 20) edgeHits++;
      }
      const val = edgeHits / Math.max(1, total);
      rowCardPresence[y] = val;
      if (y + 1 < h) rowCardPresence[y + 1] = val;
    }

    // Smooth hy & find vertical extent [by0, by1]
    // First find contiguous vertical segments where either hy or rowCardPresence is active
    const hyThr = hyMax * 0.28;
    const presMax = Math.max(...rowCardPresence);
    const presThr = Math.max(0.015, presMax * 0.22);

    // Find all rows with activity (allowing small gaps <= 16px inside rounded corners)
    const activeY = new Uint8Array(h);
    for (let y = 2; y < h - 2; y++) {
      if (hy[y] >= hyThr || rowCardPresence[y] >= presThr) activeY[y] = 1;
    }
    // Bridge gaps up to max(14, h * 0.03) pixels (between card rows!)
    const maxGapY = Math.max(14, Math.round(h * 0.032));
    let y0Run = -1;
    const bands = [];
    for (let y = 0; y < h; y++) {
      if (activeY[y]) {
        if (y0Run < 0) y0Run = y;
      } else if (y0Run >= 0) {
        // Check if gap is short
        let nextOn = -1;
        for (let k = 1; k <= maxGapY && y + k < h; k++) {
          if (activeY[y + k]) { nextOn = y + k; break; }
        }
        if (nextOn >= 0) {
          y = nextOn;
        } else {
          bands.push({ y0: y0Run, y1: y - 1, span: y - y0Run });
          y0Run = -1;
        }
      }
    }
    if (y0Run >= 0) bands.push({ y0: y0Run, y1: h - 1, span: h - y0Run });
    if (!bands.length) return null;

    // Pick tallest vertical band (the main card board, ignoring thin top/bottom HUD bars!)
    bands.sort((a, b) => b.span - a.span);
    const mainBand = bands[0];
    if (mainBand.span < h * 0.25) return null;

    // Now compute vertical edge projection vx strictly inside [mainBand.y0 .. mainBand.y1]
    const vx = new Float32Array(w);
    const stepY = Math.max(2, Math.floor(mainBand.span / 160));
    let ny = 0;
    for (let y = mainBand.y0 + 3; y < mainBand.y1 - 3; y += stepY) ny++;
    for (let x = 2; x < w - 2; x++) {
      let sum = 0;
      for (let y = mainBand.y0 + 3; y < mainBand.y1 - 3; y += stepY) {
        const p1 = (y * w + (x - 1)) * 4;
        const p2 = (y * w + (x + 1)) * 4;
        const g = Math.abs(data[p2] - data[p1]) + Math.abs(data[p2 + 1] - data[p1 + 1]) + Math.abs(data[p2 + 2] - data[p1 + 2]);
        sum += g < 70 ? g : 70;
      }
      vx[x] = sum / Math.max(1, ny);
    }

    let vxMax = 0;
    for (let x = 0; x < w; x++) if (vx[x] > vxMax) vxMax = vx[x];
    if (vxMax < 8) return null;

    const vxThr = vxMax * 0.34;
    let bx0 = -1, bx1 = -1;
    for (let x = 0; x < w; x++) if (vx[x] >= vxThr) { bx0 = x; break; }
    for (let x = w - 1; x >= 0; x--) if (vx[x] >= vxThr) { bx1 = x; break; }
    if (bx0 < 0 || bx1 - bx0 < w * 0.20) return null;

    // Recompute hy strictly inside [bx0 .. bx1] for razor-sharp top/bottom board bounds & row seams!
    const hyBoard = new Float32Array(h);
    const bxSpan = bx1 - bx0;
    const stepXB = Math.max(2, Math.floor(bxSpan / 160));
    let nxb = 0;
    for (let x = bx0 + 3; x < bx1 - 3; x += stepXB) nxb++;
    for (let y = mainBand.y0; y <= mainBand.y1; y++) {
      if (y < 1 || y >= h - 1) continue;
      let sum = 0;
      for (let x = bx0 + 3; x < bx1 - 3; x += stepXB) {
        const p1 = ((y - 1) * w + x) * 4;
        const p2 = ((y + 1) * w + x) * 4;
        const g = Math.abs(data[p2] - data[p1]) + Math.abs(data[p2 + 1] - data[p1 + 1]) + Math.abs(data[p2 + 2] - data[p1 + 2]);
        sum += g < 70 ? g : 70;
      }
      hyBoard[y] = sum / Math.max(1, nxb);
    }

    let hyBMax = 0;
    for (let y = mainBand.y0; y <= mainBand.y1; y++) if (hyBoard[y] > hyBMax) hyBMax = hyBoard[y];
    const hyBThr = hyBMax * 0.34;
    let by0 = -1, by1 = -1;
    for (let y = mainBand.y0; y <= mainBand.y1; y++) if (hyBoard[y] >= hyBThr) { by0 = y; break; }
    for (let y = mainBand.y1; y >= mainBand.y0; y--) if (hyBoard[y] >= hyBThr) { by1 = y; break; }
    if (by0 < 0 || by1 - by0 < h * 0.20) return null;

    return {
      x0: bx0,
      y0: by0,
      x1: bx1,
      y1: by1,
      bw: bx1 - bx0,
      bh: by1 - by0,
      vx,
      hy: hyBoard,
      vxMax,
      hyMax: hyBMax
    };
  }

  /**
   * Evaluate internal seam strength for k divisions of profile `prof` over [p0, p0 + span].
   */
  function evalDivisions(prof, p0, span, kMin, kMax) {
    const out = {};
    let maxMinSeam = 0;
    for (let k = kMin; k <= kMax; k++) {
      const cell = span / k;
      if (cell < 30) continue;
      const win = Math.max(3, Math.round(cell * 0.095));
      let minSeam = 1e9;
      let sumSeam = 0;
      for (let i = 1; i < k; i++) {
        const sx = p0 + i * cell;
        const vals = [];
        for (let d = -win; d <= win; d++) {
          const idx = clamp(Math.round(sx + d), 0, prof.length - 1);
          vals.push(prof[idx]);
        }
        vals.sort((a, b) => b - a);
        const topN = Math.min(4, vals.length);
        let s = 0;
        for (let t = 0; t < topN; t++) s += vals[t];
        const seamVal = s / topN;
        if (seamVal < minSeam) minSeam = seamVal;
        sumSeam += seamVal;
      }
      const avgSeam = sumSeam / (k - 1);
      if (minSeam > maxMinSeam) maxMinSeam = minSeam;
      out[k] = { k, cell, minSeam, avgSeam };
    }
    return { stats: out, maxMinSeam };
  }

  /**
   * Automatically detect flexible grid dimensions (cols C × rows R) from board edge profiles.
   * Supports 4×4, 4×5, 5×4, 6×4, 6×5, 6×6, 8×4, 8×5, 8×6, and any even C×R in [2..10]×[2..8].
   */
  function detectGridDims(box, options = {}) {
    if (options.cols > 0 && options.rows > 0) {
      return { cols: options.cols, rows: options.rows, auto: false, confidence: 1.0 };
    }

    const colEval = evalDivisions(box.vx, box.x0, box.bw, 2, 10);
    const rowEval = evalDivisions(box.hy, box.y0, box.bh, 2, 8);

    const colThresh = Math.max(12, colEval.maxMinSeam * 0.64);
    const rowThresh = Math.max(12, rowEval.maxMinSeam * 0.64);

    let best = null;
    let bestScore = -1e9;

    for (let C = 2; C <= 10; C++) {
      const cs = colEval.stats[C];
      if (!cs) continue;
      for (let R = 2; R <= 8; R++) {
        if ((C * R) % 2 !== 0) continue; // Memory boards always have pairs (even total cards)
        const rs = rowEval.stats[R];
        if (!rs) continue;

        const aspect = cs.cell / rs.cell; // MixiGame cards are ~0.80 (portrait) or ~1.0 (square)
        if (aspect < 0.48 || aspect > 1.55) continue;

        const cValid = cs.minSeam >= colThresh;
        const rValid = rs.minSeam >= rowThresh;

        // Primary criterion: BOTH axes must have all internal seams verified as real card borders!
        // Among verified subdivisions, prefer the FINEST grid (larger C & R) so 8x5 beats 4x5 and 2x5!
        let score = 0;
        if (cValid) score += 1000 + C * 65 + cs.minSeam * 1.4;
        else score += cs.minSeam * 3.5;

        if (rValid) score += 1000 + R * 65 + rs.minSeam * 1.4;
        else score += rs.minSeam * 3.5;

        // Mild preference for realistic card aspect ratio around 0.72..1.05
        const aspectPen = Math.abs(Math.log(aspect / 0.84)) * 45;
        score -= aspectPen;

        if (score > bestScore) {
          bestScore = score;
          best = {
            cols: C,
            rows: R,
            auto: true,
            validBoth: cValid && rValid,
            confidence: (cValid && rValid) ? clamp(Math.min(cs.minSeam, rs.minSeam) / Math.max(20, Math.min(box.vxMax, box.hyMax)), 0.5, 1.0) : 0.35
          };
        }
      }
    }

    if (!best) {
      return { cols: 8, rows: 5, auto: true, validBoth: false, confidence: 0.2 };
    }
    return best;
  }

  /**
   * Extract background color, border peak color, card state, and soft 10x10x4 foreground descriptor
   * for a single card cell [x0..x0+cw, y0..y0+ch].
   */
  function analyzeCell(data, w, h, x0, y0, cw, ch) {
    const getPx = (x, y) => {
      const cx = clamp(Math.round(x), 0, w - 1);
      const cy = clamp(Math.round(y), 0, h - 1);
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // 1. Sample interior card background from 4 corner-safe patches (away from border & center icon)
    const rs = [], gs = [], bs = [];
    const fracsY = [0.11, 0.14, 0.86, 0.89];
    const fracsX = [0.11, 0.15, 0.85, 0.89];
    for (let yi = 0; yi < fracsY.length; yi++) {
      for (let xi = 0; xi < fracsX.length; xi++) {
        const p = getPx(x0 + cw * fracsX[xi], y0 + ch * fracsY[yi]);
        rs.push(p[0]); gs.push(p[1]); bs.push(p[2]);
      }
    }
    const bgR = median(rs);
    const bgG = median(gs);
    const bgB = median(bs);

    // 2. Sample peak border color along top & bottom edges (x = 0.50, dy in 0..8% of cell)
    let bdMaxSum = -1;
    let bdR = 0, bdG = 0, bdB = 0;
    const bdSpan = Math.max(4, Math.round(ch * 0.08));
    for (let dy = 0; dy <= bdSpan; dy++) {
      const pTop = getPx(x0 + cw * 0.5, y0 + dy);
      const sTop = pTop[0] + pTop[1] + pTop[2];
      if (sTop > bdMaxSum) { bdMaxSum = sTop; bdR = pTop[0]; bdG = pTop[1]; bdB = pTop[2]; }
      const pBot = getPx(x0 + cw * 0.5, y0 + ch - dy);
      const sBot = pBot[0] + pBot[1] + pBot[2];
      if (sBot > bdMaxSum) { bdMaxSum = sBot; bdR = pBot[0]; bdG = pBot[1]; bdB = pBot[2]; }
    }

    // 3. Sample 32x32 grid inside [0.14..0.86] x [0.14..0.86] to extract foreground mask & RGB
    const S = 32;
    const alpha = new Float32Array(S * S);
    const rr = new Float32Array(S * S);
    const gg = new Float32Array(S * S);
    const bb = new Float32Array(S * S);

    let maxDiff = 0;
    let fgSum = 0;
    let minGx = S, maxGx = -1, minGy = S, maxGy = -1;

    // Also collect 3-band color signature for ○ △ □ card-back verification
    let topCyan = 0, midRed = 0, botGreen = 0, centerFgCount = 0;

    for (let gy = 0; gy < S; gy++) {
      const fy = 0.14 + ((gy + 0.5) / S) * 0.72;
      const py = clamp(Math.round(y0 + ch * fy), 0, h - 1);
      for (let gx = 0; gx < S; gx++) {
        const fx = 0.14 + ((gx + 0.5) / S) * 0.72;
        const px = clamp(Math.round(x0 + cw * fx), 0, w - 1);
        const p = (py * w + px) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const dr = r - bgR, dg = g - bgG, db = b - bgB;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);
        if (dist > maxDiff) maxDiff = dist;

        const a = clamp((dist - 28) / 28, 0, 1);
        const idx = gy * S + gx;
        alpha[idx] = a;
        rr[idx] = r / 255.0;
        gg[idx] = g / 255.0;
        bb[idx] = b / 255.0;

        if (a > 0.35) {
          fgSum += a;
          if (gx < minGx) minGx = gx;
          if (gx > maxGx) maxGx = gx;
          if (gy < minGy) minGy = gy;
          if (gy > maxGy) maxGy = gy;

          // Center strip for ○ △ □ check
          if (fx >= 0.32 && fx <= 0.68) {
            centerFgCount++;
            if (fy >= 0.22 && fy < 0.43 && b > 115 && g > 95 && r < 115) topCyan++;
            else if (fy >= 0.40 && fy < 0.60 && r > 125 && g < 115 && b < 130) midRed++;
            else if (fy >= 0.58 && fy <= 0.80 && g > 105 && r < 95 && b < 135) botGreen++;
          }
        }
      }
    }

    // 3b. Suppress small disconnected edge blobs (e.g. a white mouse cursor near a card's edge!)
    // Use 8-neighbor connected components (with 1-cell dilation bridge for sun rays / moon star / bomb spark)
    // and discard small blobs (< 24 pixels) that touch the outer 4-pixel border and do not overlap the center.
    if (fgSum >= 12) {
      const compId = new Int16Array(S * S).fill(-1);
      const compInfo = [];
      const queue = new Int16Array(S * S);
      for (let gy = 0; gy < S; gy++) {
        for (let gx = 0; gx < S; gx++) {
          const start = gy * S + gx;
          if (alpha[start] <= 0.35 || compId[start] >= 0) continue;
          const cid = compInfo.length;
          let qh = 0, qt = 0;
          queue[qt++] = start;
          compId[start] = cid;
          let size = 0, touchesEdge = false, touchesCenter = false;
          while (qh < qt) {
            const cur = queue[qh++];
            const cy = (cur / S) | 0;
            const cx = cur - cy * S;
            size++;
            if (cx <= 3 || cx >= S - 4 || cy <= 3 || cy >= S - 4) touchesEdge = true;
            if (cx >= 9 && cx <= S - 10 && cy >= 9 && cy <= S - 10) touchesCenter = true;
            for (let dy = -2; dy <= 2; dy++) {
              const ny = cy + dy;
              if (ny < 0 || ny >= S) continue;
              for (let dx = -2; dx <= 2; dx++) {
                const nx = cx + dx;
                if (nx < 0 || nx >= S) continue;
                const ni = ny * S + nx;
                if (compId[ni] < 0 && alpha[ni] > 0.35) {
                  compId[ni] = cid;
                  queue[qt++] = ni;
                }
              }
            }
          }
          compInfo.push({ size, touchesEdge, touchesCenter });
        }
      }
      if (compInfo.length > 1) {
        let removedAny = false;
        for (let i = 0; i < S * S; i++) {
          const cid = compId[i];
          if (cid >= 0) {
            const ci = compInfo[cid];
            if (!ci.touchesCenter && ci.touchesEdge && ci.size < 36) {
              alpha[i] = 0;
              removedAny = true;
            }
          }
        }
        if (removedAny) {
          minGx = S; maxGx = -1; minGy = S; maxGy = -1; fgSum = 0;
          for (let gy = 0; gy < S; gy++) {
            for (let gx = 0; gx < S; gx++) {
              const a = alpha[gy * S + gx];
              if (a > 0.35) {
                fgSum += a;
                if (gx < minGx) minGx = gx;
                if (gx > maxGx) maxGx = gx;
                if (gy < minGy) minGy = gy;
                if (gy > maxGy) maxGy = gy;
              }
            }
          }
        }
      }
    }

    // 4. Build area-averaged 10x10x4 foreground descriptor inside tight square bbox (scale-invariant!)
    const M = 10;
    const feat = new Float32Array(M * M * 4);
    if (fgSum >= 8 && maxGx >= minGx) {
      const fbw = maxGx - minGx + 1;
      const fbh = maxGy - minGy + 1;
      const side = Math.max(fbw, fbh, 10) * 1.10;
      const fcx = (minGx + maxGx + 1) * 0.5;
      const fcy = (minGy + maxGy + 1) * 0.5;
      const xLo = fcx - side * 0.5;
      const yLo = fcy - side * 0.5;
      const cellS = side / M;

      for (let my = 0; my < M; my++) {
        const sy0 = yLo + my * cellS;
        const sy1 = sy0 + cellS;
        const iy0 = clamp(Math.floor(sy0), 0, S - 1);
        const iy1 = clamp(Math.ceil(sy1), 0, S - 1);
        for (let mx = 0; mx < M; mx++) {
          const sx0 = xLo + mx * cellS;
          const sx1 = sx0 + cellS;
          const ix0 = clamp(Math.floor(sx0), 0, S - 1);
          const ix1 = clamp(Math.ceil(sx1), 0, S - 1);

          let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
          for (let iy = iy0; iy <= iy1; iy++) {
            const rowOff = iy * S;
            for (let ix = ix0; ix <= ix1; ix++) {
              const id = rowOff + ix;
              const a = alpha[id];
              sa += a;
              if (a > 0.05) {
                sr += rr[id] * a;
                sg += gg[id] * a;
                sb += bb[id] * a;
              }
              cnt++;
            }
          }
          const outIdx = (my * M + mx) * 4;
          const meanA = cnt > 0 ? sa / cnt : 0;
          if (sa > 0.05) {
            feat[outIdx] = sr / sa;
            feat[outIdx + 1] = sg / sa;
            feat[outIdx + 2] = sb / sa;
            feat[outIdx + 3] = meanA;
          }
        }
      }
    }

    // 5. Match against 20 icon templates + _back template
    const dBack = softDist(feat, TEMPLATES._back);
    let bestIconId = null;
    let bestIconDist = 9.9;
    let secondIconDist = 9.9;

    for (let i = 0; i < ICON_IDS.length; i++) {
      const id = ICON_IDS[i];
      const d = softDist(feat, TEMPLATES[id]);
      if (d < bestIconDist) {
        secondIconDist = bestIconDist;
        bestIconDist = d;
        bestIconId = id;
      } else if (d < secondIconDist) {
        secondIconDist = d;
      }
    }

    // 6. Classify card state!
    const isTealMatched =
      (bgG >= 54 && (bgG - bgR) >= 34 && (bgB - bgG) <= 24) ||
      (bdG >= 135 && (bdG - bdR) >= 55 && bgG >= 45);
    const isRedMismatch =
      (bgR >= 46 && (bgR - bgG) >= 10) ||
      (bdR >= 120 && (bdR - bdG) >= 40 && bgR >= 36);
    const isNavyBg = !isTealMatched && !isRedMismatch && (bgB > bgR + 14 && bgG < 58);

    const hasThreeBandBack = (topCyan >= 4 && midRed >= 3 && botGreen >= 2 && centerFgCount < 170);

    let state = 'flipped';
    let iconId = null;
    let confidence = 0;
    let isKnownTemplate = false;

    if (maxDiff < 110 || fgSum < 10) {
      // Mid-flip animation or blank card (e.g. img1 row 1 col 5)
      state = 'transition';
    } else if (isNavyBg && (hasThreeBandBack || (dBack < 0.72 && dBack < bestIconDist + 0.06))) {
      state = 'back';
      confidence = clamp(1 - dBack / 0.9, 0.5, 1.0);
    } else {
      state = isTealMatched ? 'matched' : (isRedMismatch ? 'mismatch' : 'flipped');
      // Check if it matches one of the 20 built-in icons with strong confidence
      if (bestIconDist <= 0.34) {
        iconId = bestIconId;
        isKnownTemplate = true;
        confidence = clamp(1 - bestIconDist / 0.45, 0.25, 1.0);
      } else {
        // Unknown / custom icon (will be dynamically matched by MemorySolver using `feat`)
        iconId = null;
        isKnownTemplate = false;
        confidence = 0.6;
      }
    }

    return {
      state,
      iconId,
      isKnownTemplate,
      confidence,
      bestIconDist,
      secondIconDist,
      dBack,
      maxDiff,
      fgSum,
      bg: [bgR, bgG, bgB],
      feat: state === 'back' || state === 'transition' ? null : feat
    };
  }

  /**
   * Main analysis entry point for a Memory Card game frame.
   * @param {ImageData} imageData
   * @param {Object} options - { cols?: number, rows?: number, lockedBox?: {x0,y0,x1,y1,bw,bh} }
   */
  function analyzeMemoryImage(imageData, options = {}) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    let box = null;
    if (options.lockedBox) {
      box = options.lockedBox;
    } else {
      box = detectBoardBox(data, w, h);
    }

    if (!box || box.bw < 80 || box.bh < 80) {
      return {
        ok: false,
        error: 'Không phát hiện được bàn thẻ lật trong khung hình. Hãy dùng "✂️ Cắt vùng game" hoặc chụp rõ khung bàn thẻ.'
      };
    }

    const dims = detectGridDims(box, {
      cols: options.cols || 0,
      rows: options.rows || 0
    });
    const C = dims.cols;
    const R = dims.rows;
    const cw = box.bw / C;
    const ch = box.bh / R;

    const cells = Array.from({ length: R }, () => new Array(C));
    const counts = { back: 0, flipped: 0, mismatch: 0, matched: 0, transition: 0, unknownIcon: 0 };

    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const cx0 = box.x0 + c * cw;
        const cy0 = box.y0 + r * ch;
        const info = analyzeCell(data, w, h, cx0, cy0, cw, ch);
        info.r = r;
        info.c = c;
        info.rect = { x: cx0, y: cy0, w: cw, h: ch };
        cells[r][c] = info;
        counts[info.state] = (counts[info.state] || 0) + 1;
        if ((info.state === 'flipped' || info.state === 'mismatch' || info.state === 'matched') && !info.isKnownTemplate) {
          counts.unknownIcon++;
        }
      }
    }

    // Sanity check: a real memory board shouldn't be 90%+ blank/transition
    const totalCards = R * C;
    if (counts.transition > totalCards * 0.75) {
      return {
        ok: false,
        error: 'Khung hình hiện tại không giống bàn lật thẻ (hoặc toàn bộ thẻ đang chuyển động).'
      };
    }

    return {
      ok: true,
      cols: C,
      rows: R,
      totalCards,
      autoDims: dims.auto,
      dimsConfidence: dims.confidence,
      box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, bw: box.bw, bh: box.bh, cw, ch },
      cells,
      counts
    };
  }

  return {
    ICONS,
    ICON_IDS,
    TEMPLATES,
    softDist,
    analyzeMemoryImage
  };
});
