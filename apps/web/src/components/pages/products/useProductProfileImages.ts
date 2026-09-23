import { useEffect, useState } from 'react'

import {
  getProductProfileImages, requestProductProfileImages,
  type ProductProfileImageState,
} from '@/lib/products/client'
import {
  PRODUCT_PROFILE_IMAGES_STARTED_EVENT, productIdFromProfileImagesEvent,
} from './profile-image-state'
import { readResourceCache, writeResourceCache } from '@/lib/cache/resource-cache'

/** 按产品分键：一张卡片一份，互不覆盖。 */
function profileImagesCacheKey(productId: string): string {
  return `product:profile-images:${productId}`
}

/** 两次状态读取的间隔。出图正常十几秒，5 秒一拍足够跟上，又不会把接口打满。 */
export const PROFILE_IMAGE_POLL_MS = 5_000

export interface ProductProfileImagesState {
  readonly avatar: ProductProfileImageState
  readonly cover: ProductProfileImageState
}

export interface UseProductProfileImagesOptions {
  /**
   * 读到 failed 时自动补发一次 `mode:"manual"` 重试。
   *
   * **只有产品详情页该开这个开关。** 服务端 claimInitial 是
   * `createMany({ skipDuplicates })` 且要求两行都是新建的——只要 avatar/cover 行已经存在
   * （哪怕是 FAILED），之后所有 mode:"initial" 都抢不到 claim，于是这个产品永远不会有
   * 第二次尝试。出图服务短暂不可达（代理端口改掉那次）就足以让一个产品终身没有封面。
   * `mode:"manual"` 走 prepareManual，把两行重置回 GENERATING 再跑一次。
   *
   * 列表页**必须关着**：一屏十几张卡，每张都自动重试，一次进页面就是十几个出图任务
   * 同时打出去。真要重试，进详情页就会发生，而且每次进页面至多一次。
   */
  readonly recoverOnFailure?: boolean
}

/**
 * 读取并跟踪一个产品的视觉素材状态。
 *
 * ## 为什么必须轮询
 *
 * 出图是「发完就不管」的后台任务：`requestProductProfileImages` 立刻返回 202，
 * 真正的生成在服务端异步跑几十秒。没有 WebSocket、没有 SSE，客户端知道它跑完了的
 * 唯一办法就是再读一次。
 *
 * 原来只有产品详情页在轮询，**列表页的卡片是进页面读一次就完**——这就是真机上
 * 「图生成好了，产品卡片不刷新，得点进详情再退回来才看得到」的全部原因。
 * 两处共用这一个 hook 之后，卡片和详情页的行为就一致了。
 *
 * ## 稳态零请求
 *
 * 只有存在 pending 的素材才会排下一拍，两张都落定（ready / failed）就彻底停。
 * 所以一屏卡片里通常只有刚上传的那一张在轮询，其余的读完一次就再不发请求。
 */
export function useProductProfileImages(
  productId: string,
  productName: string,
  options: UseProductProfileImagesOptions = {},
): ProductProfileImagesState | undefined {
  const { recoverOnFailure = false } = options
  /*
    读到的状态和它属于哪个产品绑在一起存。

    换产品时不在 effect 里 setImages(undefined) 重置——那是 effect 内的同步 setState，
    会多触发一次级联渲染。把 productId 一起存进 state，渲染时比一下就知道手上这份
    是不是当前产品的：不是就当没有，下一拍读取回来自然会覆盖。
  */
  const [loaded, setLoaded] = useState<{ productId: string; images: ProductProfileImagesState } | undefined>(
    // 首帧就用缓存，卡片不再从灰色占位开始。这个 hook 是**每张卡片各调一次**的，
    // 产品资料库十几个产品就是十几次独立请求；缓存让切回本页时它们一次都不必再发。
    () => {
      const hit = readResourceCache<ProductProfileImagesState>(profileImagesCacheKey(productId))
      return hit ? { productId, images: hit.value } : undefined
    },
  )
  const images = loaded?.productId === productId ? loaded.images : undefined

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    /** 每次进这一页（或换产品）至多补发一次重试——出图真的坏掉时不会反复打。 */
    let recoveryAttempted = false

    const read = () => {
      void getProductProfileImages(productId)
        .then((next) => {
          if (!active) return
          const images = { avatar: next.avatar, cover: next.cover }
          writeResourceCache(profileImagesCacheKey(productId), images)
          setLoaded({ productId, images })

          const pending = next.avatar?.status === 'pending' || next.cover?.status === 'pending'
          if (pending) {
            timer = setTimeout(read, PROFILE_IMAGE_POLL_MS)
            return
          }

          const failed = next.avatar?.status === 'failed' || next.cover?.status === 'failed'
          // 「被中断」在列表页也自动补发一次。列表页平时关着自动重试，是怕出图服务一抖、
          // 一屏十几张卡同时重试；而中断不是服务的问题——是持有任务的进程被部署重启杀掉了，
          // 重试几乎必然成功，数量也有界（只等于重启那一刻正在出图的产品数）。
          // 不放开这一类，服务端把僵尸行回收成 failed 之后，列表页的卡片仍然没有任何恢复手段。
          const interrupted = (next.avatar?.status === 'failed' && next.avatar.reason === 'interrupted')
            || (next.cover?.status === 'failed' && next.cover.reason === 'interrupted')
          if (!failed || !(recoverOnFailure || interrupted) || recoveryAttempted) return
          recoveryAttempted = true
          void requestProductProfileImages({ id: productId, name: productName }, 'manual').then(() => {
            if (!active) return
            timer = setTimeout(read, PROFILE_IMAGE_POLL_MS)
          }).catch(() => undefined)
        })
        .catch(() => {
          // 视觉素材是可选增强：读失败就维持上一次的值，由 ProductGeneratedImage 显示中性占位。
          // 不重排下一拍——接口真的挂了时，重排等于无限重试一个必然失败的请求。
        })
    }
    // 图已经出好、且缓存还新鲜时就不必再问一次；仍在 pending 的必须继续轮询，
    // 否则用户会停在"生成中"上再也等不到结果。
    const cached = readResourceCache<ProductProfileImagesState>(profileImagesCacheKey(productId))
    const settled = cached !== undefined
      && cached.value.avatar?.status !== 'pending'
      && cached.value.cover?.status !== 'pending'
    if (!(cached?.fresh && settled)) read()

    /*
      出图任务刚被受理时重新开始读。

      没有这一条，轮询就只覆盖「已经在生成中」：用户停在产品资料库页面上传资料时，
      卡片是在解析开始前挂载的，那一刻服务端还没有任何图片行，读回来是 `empty`——
      不是 pending，轮询当场停掉。十几秒后出图才真正开始，而卡片早就不看了。
      真机上"看不到环、刷新才有图"就是这么来的。

      `empty` 不能无脑接着轮询（从没传过资料的产品永远是 empty，那是一条打不完的请求），
      所以用事件精确触发。事件在服务端受理之后才发，此时行已建好，读必定是 pending。
    */
    const onStarted = (event: Event) => {
      if (productIdFromProfileImagesEvent(event) !== productId) return
      // 先掐掉在途的那一拍，否则会出现两条并行的轮询链。
      if (timer) clearTimeout(timer)
      recoveryAttempted = false
      read()
    }
    window.addEventListener(PRODUCT_PROFILE_IMAGES_STARTED_EVENT, onStarted)

    return () => {
      active = false
      if (timer) clearTimeout(timer)
      window.removeEventListener(PRODUCT_PROFILE_IMAGES_STARTED_EVENT, onStarted)
    }
    // productName 是值不是引用：产品对象被刷新但名字没变时不会重跑这次读取。
  }, [productId, productName, recoverOnFailure])

  return images
}
