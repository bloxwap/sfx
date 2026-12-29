package android.system
import android.content.res.AssetFileDescriptor
import java.io.FileDescriptor

object Os {
  fun pread(fd: FileDescriptor, bytes: ByteArray, byteOffset: Int, byteCount: Int, offset: Long): Int {
    val data = AssetFileDescriptor.backing[fd] ?: return 0
    val start = offset.toInt()
    if (start < 0 || start >= data.size) return 0
    val count = minOf(byteCount, data.size - start)
    System.arraycopy(data, start, bytes, byteOffset, count)
    return count
  }
}
