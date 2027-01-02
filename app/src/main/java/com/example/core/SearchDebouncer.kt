package com.example.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Runs [onQuery] only after [delayMs] without a newer [submit]. */
class SearchDebouncer(
    private val scope: CoroutineScope,
    private val delayMs: Long = 300,
    private val onQuery: (String) -> Unit
) {
    private var job: Job? = null

    fun submit(query: String) {
        job?.cancel()
        job = scope.launch {
            delay(delayMs)
            onQuery(query)
        }
    }
}
