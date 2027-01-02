package com.example

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class NetworkSecurityConfigTest {

    // Gradle runs unit tests with the module directory (app/) as the working directory
    private fun elements(path: String, tag: String): List<Element> {
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(File(path)).getElementsByTagName(tag)
        return (0 until nodes.length).map { nodes.item(it) as Element }
    }

    private fun config(tag: String) = elements("src/main/res/xml/network_security_config.xml", tag)

    @Test
    fun cleartextIsNeverAllowed() {
        val blocks = config("base-config") + config("domain-config")
        assertEquals(1, config("base-config").size)
        assertTrue(blocks.all { it.getAttribute("cleartextTrafficPermitted") == "false" })
    }

    @Test
    fun onlySystemCertificatesAreTrusted() {
        val sources = config("certificates").map { it.getAttribute("src") }
        assertTrue(sources.isNotEmpty() && sources.all { it == "system" })
    }

    @Test
    fun appAndBackendDomainsAreCoveredWithSubdomains() {
        val domains = config("domain")
        val names = domains.map { it.textContent.trim() }
        assertTrue(names.containsAll(listOf("ixzt.app", "googleapis.com", "cloudfunctions.net")))
        assertTrue(domains.all { it.getAttribute("includeSubdomains") == "true" })
    }

    @Test
    fun manifestUsesTheConfigAndHasNoHttpDeepLink() {
        val app = elements("src/main/AndroidManifest.xml", "application").single()
        assertEquals("@xml/network_security_config", app.getAttribute("android:networkSecurityConfig"))
        assertEquals("false", app.getAttribute("android:usesCleartextTraffic"))
        val schemes = elements("src/main/AndroidManifest.xml", "data").map { it.getAttribute("android:scheme") }
        assertTrue("https" in schemes)
        assertTrue("http" !in schemes)
    }
}
