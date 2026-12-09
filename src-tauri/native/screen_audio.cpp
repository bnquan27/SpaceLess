#define NOMINMAX
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

namespace {
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::Make;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;
using Microsoft::WRL::ClassicCom;

constexpr unsigned sample_rate = 48000;
constexpr unsigned channels = 2;

class Activation final : public RuntimeClass<RuntimeClassFlags<ClassicCom>,
    IActivateAudioInterfaceCompletionHandler, FtmBase> {
public:
    const HANDLE event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ~Activation() { if (event) CloseHandle(event); }

    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation *operation) override {
        ComPtr<IUnknown> result;
        HRESULT activated = E_FAIL;
        status = operation->GetActivateResult(&activated, &result);
        if (SUCCEEDED(status)) status = activated;
        if (SUCCEEDED(status)) status = result.As(&client);
        SetEvent(event);
        return S_OK;
    }

    HRESULT status = E_FAIL;
    ComPtr<IAudioClient> client;
};

struct Loopback {
    HRESULT apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    ComPtr<IAudioClient> client;
    ComPtr<IAudioCaptureClient> packets;
    HANDLE ready = nullptr;

    ~Loopback() {
        if (client) client->Stop();
        packets.Reset();
        client.Reset();
        if (ready) CloseHandle(ready);
        if (SUCCEEDED(apartment)) CoUninitialize();
    }

    HRESULT open(DWORD pid, bool exclude) {
        if (FAILED(apartment)) return apartment;
        auto callback = Make<Activation>();
        if (!callback || !callback->event) return E_OUTOFMEMORY;

        AUDIOCLIENT_ACTIVATION_PARAMS loopback = {};
        loopback.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
        loopback.ProcessLoopbackParams = {pid, exclude ? PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE
                                                       : PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE};
        PROPVARIANT params = {};
        params.vt = VT_BLOB;
        params.blob = {sizeof(loopback), reinterpret_cast<BYTE *>(&loopback)};

        ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
        auto status = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            __uuidof(IAudioClient), &params, callback.Get(), &operation);
        if (FAILED(status)) return status;
        if (WaitForSingleObject(callback->event, 2500) != WAIT_OBJECT_0) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        if (FAILED(callback->status)) return callback->status;
        client = std::move(callback->client);

        WAVEFORMATEX format = {};
        format.wFormatTag = WAVE_FORMAT_PCM;
        format.nChannels = channels;
        format.nSamplesPerSec = sample_rate;
        format.wBitsPerSample = 16;
        format.nBlockAlign = channels * sizeof(int16_t);
        format.nAvgBytesPerSec = sample_rate * format.nBlockAlign;
        status = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            0, 0, &format, nullptr);
        if (FAILED(status)) return status;
        ready = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!ready) return HRESULT_FROM_WIN32(GetLastError());
        status = client->SetEventHandle(ready);
        if (FAILED(status)) return status;
        status = client->GetService(IID_PPV_ARGS(&packets));
        if (FAILED(status)) return status;
        return client->Start();
    }
};
}

extern "C" int spaceless_loopback_open(uint32_t pid, bool exclude, void **out) {
    std::unique_ptr<Loopback> capture(new (std::nothrow) Loopback);
    if (!capture) return E_OUTOFMEMORY;
    const auto result = capture->open(pid, exclude);
    if (SUCCEEDED(result)) *out = capture.release();
    return result;
}

extern "C" int spaceless_loopback_read(void *handle, int16_t *samples, unsigned capacity,
                                        unsigned *frames, bool *discontinuity) {
    auto &capture = *static_cast<Loopback *>(handle);
    *frames = 0;
    *discontinuity = false;
    UINT32 pending = 0;
    auto result = capture.packets->GetNextPacketSize(&pending);
    if (FAILED(result)) return result;
    if (!pending) {
        if (WaitForSingleObject(capture.ready, 10) == WAIT_FAILED) return HRESULT_FROM_WIN32(GetLastError());
        result = capture.packets->GetNextPacketSize(&pending);
        if (FAILED(result) || !pending) return result;
    }

    BYTE *buffer = nullptr;
    UINT32 length = 0;
    DWORD flags = 0;
    result = capture.packets->GetBuffer(&buffer, &length, &flags, nullptr, nullptr);
    if (FAILED(result)) return result;
    *frames = std::min(length, capacity);
    *discontinuity = (flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY) != 0 || length > capacity;
    const auto bytes = *frames * channels * sizeof(int16_t);
    if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) || !buffer) std::memset(samples, 0, bytes);
    else std::memcpy(samples, buffer + (length - *frames) * channels * sizeof(int16_t), bytes);
    return capture.packets->ReleaseBuffer(length);
}

extern "C" void spaceless_loopback_close(void *handle) {
    delete static_cast<Loopback *>(handle);
}
