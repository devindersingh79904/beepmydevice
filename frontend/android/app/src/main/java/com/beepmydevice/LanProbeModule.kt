package com.beepmydevice

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The WiFi sweep's probe: does anything accept a TCP connection at this address and port?
 *
 * A plain socket rather than an http:// request (FE-017). Android's cleartext policy governs the
 * HTTP stacks, not sockets, so the release network security config can forbid cleartext for
 * every host — the API included — while the sweep still works. Nothing is sent: a completed
 * handshake is the whole answer, as any HTTP reply was before.
 *
 * Only private IPv4 literals are accepted, so this is a LAN probe and not a general-purpose
 * socket for the JS side.
 *
 * JS: `NativeModules.LanProbe.reachable(ip, port, timeoutMs)` resolves a boolean.
 */
class LanProbeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {

  // The bridge runs @ReactMethod calls on one thread; the sweep keeps many probes in flight.
  private val executor: ExecutorService = Executors.newCachedThreadPool()

  override fun getName(): String = NAME

  @ReactMethod
  fun reachable(ip: String, port: Double, timeoutMs: Double, promise: Promise) {
    val address = privateIpv4(ip)
    if (address == null) {
      promise.reject(E_NOT_PRIVATE, "Not a private IPv4 address")
      return
    }
    executor.execute { promise.resolve(connects(address, port.toInt(), timeoutMs.toInt())) }
  }

  override fun invalidate() {
    executor.shutdownNow()
    super.invalidate()
  }

  private fun connects(address: InetAddress, port: Int, timeoutMs: Int): Boolean =
      runCatching {
            Socket().use { it.connect(InetSocketAddress(address, port), timeoutMs) }
            true
          }
          .getOrDefault(false)

  /** The address, if `ip` is a dotted-quad literal in a private range; never a DNS lookup. */
  private fun privateIpv4(ip: String): InetAddress? {
    if (!IPV4_LITERAL.matches(ip)) {
      return null
    }
    val address = runCatching { InetAddress.getByName(ip) }.getOrNull()
    return address?.takeIf { it is Inet4Address && it.isSiteLocalAddress }
  }

  companion object {
    const val NAME = "LanProbe"
    private const val E_NOT_PRIVATE = "E_NOT_PRIVATE"
    private val IPV4_LITERAL = Regex("""^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$""")
  }
}
