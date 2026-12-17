package app.soundclaude.mobile

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.webkit.WebView
import androidx.annotation.RequiresApi
import org.json.JSONObject

/**
 * Rounded-rectangle refraction adapted from Kyant0/AndroidLiquidGlass
 * backdrop/internal/Shaders.kt (28df770), Copyright 2025 Kyant.
 * Apache-2.0, see ui/vendor/AndroidLiquidGlass-LICENSE.txt.
 * Adapted for three CSS rectangles in one Android WebView layer.
 */
@RequiresApi(33)
internal class GlassLens(private val view: WebView) {
    private val lens by lazy { RuntimeShader("""
        uniform shader content;
        uniform float4 dock;
        uniform float4 tabs;
        uniform float4 search;
        uniform float scale;

        float2 offsetAt(float2 p, float4 rect, float r) {
            float2 h = rect.zw * 0.5;
            float2 c = p - rect.xy - h;
            if (abs(c.x) >= h.x || abs(c.y) >= h.y) return float2(0.0);
            float radius = min(r * scale, min(h.x, h.y));
            float2 q = abs(c) - h + float2(radius);
            float2 edge = max(q, float2(0.0));
            float sd = length(edge) - radius + min(max(q.x, q.y), 0.0);
            float depth = 9.0 * scale;
            if (sd >= 0.0 || sd <= -depth) return float2(0.0);
            float x = 1.0 + sd / depth;
            float bend = 1.0 - sqrt(max(0.0, 1.0 - x * x));
            float2 normal = sign(c) * edge / max(length(edge), 0.001);
            return -normal * bend * 5.0 * scale * smoothstep(0.0, scale, -sd);
        }
        half4 main(float2 p) {
            float2 d = offsetAt(p, dock, 25.0) + offsetAt(p, tabs, 32.0) + offsetAt(p, search, 22.0);
            return content.eval(p + d);
        }
    """.trimIndent()) }

    fun apply(data: String) {
        if (data == "off") {
            view.setRenderEffect(null)
            return
        }
        val state = JSONObject(data)
        val scale = view.width / state.getDouble("width").coerceAtLeast(1.0).toFloat()
        lens.setFloatUniform("scale", scale)
        for (key in listOf("dock", "tabs", "search")) {
            val rect = state.getJSONArray(key)
            lens.setFloatUniform(key, FloatArray(4) { rect.getDouble(it).toFloat() * scale })
        }
        view.setRenderEffect(RenderEffect.createRuntimeShaderEffect(lens, "content"))
        android.util.Log.d("SoundClaudeGlass", "Lens active")
    }
}
