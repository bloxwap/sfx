package android.content.res
import java.io.ByteArrayInputStream
import java.io.FileDescriptor
import java.util.WeakHashMap

open class AssetManager {
  val files = mutableMapOf<String, ByteArray>()
  var openCalls = 0
  fun open(name: String): ByteArrayInputStream {
    openCalls++
    return ByteArrayInputStream(files[name] ?: error("missing"))
  }
  fun openFd(name: String): AssetFileDescriptor {
    val bytes = files[name] ?: error("missing")
    val fd = FileDescriptor()
    AssetFileDescriptor.backing[fd] = bytes
    return AssetFileDescriptor(fd, 0L, bytes.size.toLong())
  }
}

class AssetFileDescriptor(
  val fileDescriptor: FileDescriptor,
  val startOffset: Long,
  val length: Long,
) : AutoCloseable {
  override fun close() {}
  companion object {
    val backing = WeakHashMap<FileDescriptor, ByteArray>()
  }
}
